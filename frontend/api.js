(() => {
  const key = 'unvague-session';
  const demoTokens = { client: 'local-demo', freelancer: 'demo-freelancer', admin: 'demo-admin', 'freelancer-2': 'demo-freelancer-2' };
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { sessionStorage.removeItem(key); }
  let config;
  function save(value) {
    session = value;
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  }
  async function jsonResult(response, fallback) {
    let data;
    try { data = response.status === 204 ? null : await response.json(); }
    catch { throw Object.assign(new Error(fallback + ' (' + response.status + '). Try again shortly.'), { status: response.status }); }
    if (!response.ok) throw Object.assign(new Error(data?.msg || data?.message || data?.error_description || data?.error || fallback), { status: response.status, code: data?.error_code || data?.code });
    return data;
  }
  async function request(path, method = 'GET', body, token = session?.token) {
    const response = await fetch('/api' + path, {
      method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000)
    });
    return jsonResult(response, 'Backend request failed');
  }
  async function settings() { return config ||= await request('/auth/config', 'GET', undefined, null); }
  async function cloudToken(grant, body) {
    const { url, key } = await settings();
    const response = await fetch(url.replace(/\/$/, '') + '/auth/v1/token?grant_type=' + grant, {
      method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
    });
    const data = await jsonResult(response, 'Sign-in failed');
    const requestedRole = data.user?.user_metadata?.requested_workspace_role;
    const signupRole = !data.user?.app_metadata?.workspace_role && ['client', 'freelancer'].includes(requestedRole) ? requestedRole : null;
    return { token: data.access_token, refresh: data.refresh_token, storage: 'supabase', signupRole };
  }
  async function signUp({ email, password, name, age, phone, role }) {
    const { storage, url, key } = await settings();
    if (storage !== 'supabase') throw new Error('Account registration is available in cloud mode.');
    if (!['client', 'freelancer'].includes(role)) throw new Error('Choose a client or freelancer account.');
    const endpoint = new URL('/auth/v1/signup', url);
    endpoint.searchParams.set('redirect_to', new URL('login.html', location.href).origin + '/login.html');
    const response = await fetch(endpoint, {
      method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, data: { full_name: name, age: Number(age), phone_number: phone, requested_workspace_role: role } }),
      signal: AbortSignal.timeout(20000)
    });
    const data = await jsonResult(response, 'Sign-up failed');
    return { verificationRequired: !data.access_token };
  }
  async function resendConfirmation(email) {
    const { storage, url, key } = await settings();
    if (storage !== 'supabase') throw new Error('Email verification is available in cloud mode.');
    const endpoint = new URL('/auth/v1/resend', url);
    endpoint.searchParams.set('redirect_to', new URL('login.html', location.href).origin + '/login.html');
    const response = await fetch(endpoint, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'signup', email }), signal: AbortSignal.timeout(20000) });
    await jsonResult(response, 'Could not resend confirmation');
  }
  async function requestPasswordReset(email) {
    const { url, key } = await settings();
    const endpoint = new URL('/auth/v1/recover', url);
    endpoint.searchParams.set('redirect_to', location.origin + '/login.html');
    const response = await fetch(endpoint, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email }), signal: AbortSignal.timeout(20000) });
    await jsonResult(response, 'Could not request password reset');
  }
  async function resetPassword(token, password) {
    const { url, key } = await settings();
    const response = await fetch(new URL('/auth/v1/user', url), { method: 'PUT', headers: { apikey: key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }), signal: AbortSignal.timeout(20000) });
    await jsonResult(response, 'Could not reset password');
    save(null);
  }
  let refreshing;
  async function call(path, method = 'GET', body) {
    const sentToken = session?.token;
    try { return await request(path, method, body); }
    catch (error) {
      if (error.status !== 401 || !session?.refresh) throw error;
      if (sentToken === session.token) {
        refreshing ||= cloudToken('refresh_token', { refresh_token: session.refresh }).then(save).finally(() => { refreshing = null; });
        await refreshing;
      }
      return request(path, method, body);
    }
  }
  async function enter(role, credentials) {
    const { storage } = await settings();
    if (storage === 'local' && role) {
      if (!demoTokens[role]) throw new Error('Choose a demo workspace.');
      save({ token: demoTokens[role], storage });
    } else if (storage === 'supabase' && credentials) {
      save(await cloudToken('password', credentials));
    } else if (!session || session.storage !== storage) {
      throw new Error('Sign in to your account first.');
    }
    try {
      if (session.signupRole) {
        await call('/auth/complete-signup', 'POST', { role: session.signupRole });
        save({ ...session, signupRole: null });
      }
      return await call('/session', 'POST', {});
    }
    catch (error) { save(null); throw error; }
  }
  window.UnvagueAPI = { call, settings, enter, signUp, resendConfirmation, requestPasswordReset, resetPassword, hasSession: () => Boolean(session), signOut: () => save(null) };
})();
