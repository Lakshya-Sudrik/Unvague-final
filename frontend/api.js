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
  async function request(path, method = 'GET', body, token = session?.token) {
    const response = await fetch('/api' + path, {
      method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000)
    });
    const result = response.status === 204 ? null : await response.json();
    if (!response.ok) throw Object.assign(new Error(result?.error || 'Request failed (' + response.status + ')'), { status: response.status });
    return result;
  }
  async function settings() { return config ||= await request('/auth/config', 'GET', undefined, null); }
  async function cloudToken(grant, body) {
    const { url, key } = await settings();
    const response = await fetch(url.replace(/\/$/, '') + '/auth/v1/token?grant_type=' + grant, {
      method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.msg || data.error_description || 'Sign-in failed');
    const requestedRole = data.user?.user_metadata?.requested_workspace_role;
    const signupRole = !data.user?.app_metadata?.workspace_role && ['client', 'freelancer'].includes(requestedRole) ? requestedRole : null;
    return { token: data.access_token, refresh: data.refresh_token, storage: 'supabase', signupRole };
  }
  async function signUp({ email, password, name, role }) {
    const { storage, url, key } = await settings();
    if (storage !== 'supabase') throw new Error('Account registration is available in cloud mode.');
    if (!['client', 'freelancer'].includes(role)) throw new Error('Choose a client or freelancer account.');
    const endpoint = new URL('/auth/v1/signup', url);
    endpoint.searchParams.set('redirect_to', new URL('login.html', location.href).origin + '/login.html');
    const response = await fetch(endpoint, {
      method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, data: { full_name: name, requested_workspace_role: role } }),
      signal: AbortSignal.timeout(20000)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.msg || data.message || data.error_description || 'Sign-up failed. Please try again.');
    return { verificationRequired: !data.access_token };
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
  window.UnvagueAPI = { call, settings, enter, signUp, hasSession: () => Boolean(session), signOut: () => save(null) };
})();
