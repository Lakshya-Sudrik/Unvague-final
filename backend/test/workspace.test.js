const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createApp } = require('../src/app')
const { local, cloud } = require('../src/store')
const { emptyState } = require('../src/workspace')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const client = 'local-demo',
  freelancer = 'demo-freelancer',
  admin = 'demo-admin',
  other = 'demo-client-2',
  otherFreelancer = 'demo-freelancer-2'
function api(t, store = local(':memory:'), config = {}) {
  const app = createApp(config, store),
    server = app.listen(0, '127.0.0.1')
  const ready = server.listening ? Promise.resolve() : once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    app.locals.close()
  })
  return async (method, route, body, as = client, expected = 200) => {
    await ready
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, {
      method,
      headers: { Authorization: `Bearer ${as}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const value = response.status === 204 ? null : await response.json()
    assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(value)}`)
    return value
  }
}
const profile = {
  fullName: 'Asha',
  bio: 'Full stack developer',
  skills: ['React', 'Figma'],
  styles: ['minimalist'],
  portfolio: ['https://example.com/work'],
  location: 'Ahmedabad',
  min: 2000,
  max: 30000,
  hourlyRate: 600,
  currency: 'INR',
  available: true
}
async function createBrief(call, as = client) {
  return call(
    'POST',
    '/briefs',
    { request: 'Build a React website with login and contact form in 3 weeks, budget INR 20000.' },
    as,
    201
  )
}
async function requestProject(call, briefId, as = client, target = freelancer) {
  return call(
    'POST',
    '/requests',
    {
      type: 'project',
      briefId,
      freelancerId: target,
      amount: 20000,
      currency: 'INR',
      startDate: '2027-01-01',
      endDate: '2027-01-21'
    },
    as,
    201
  )
}

test('complete client, freelancer and administrator workflow', async (t) => {
  const call = api(t)
  assert.equal((await call('GET', '/me', undefined, freelancer)).role, 'freelancer')
  assert.equal((await call('GET', '/me', undefined, admin)).role, 'admin')
  await call('GET', '/me', undefined, 'forged-admin', 401)
  await call('GET', '/admin/overview', undefined, client, 403)
  await call('PATCH', '/freelancers/me', profile, client, 403)
  await call('PATCH', '/freelancers/me', profile, freelancer)
  const brief = await createBrief(call)
  assert.equal(brief.completeness.total, 11)
  const edited = await call('PATCH', `/briefs/${brief.id}/details`, {
    version: brief.version,
    details: {
      projectName: 'Storefront',
      description: 'Build the storefront',
      category: 'website',
      skills: ['React'],
      deliverables: ['Login', 'Contact form'],
      deadline: '2027-01-21',
      budget: 20000,
      duration: '3 weeks',
      references: ['https://example.com'],
      contentReadiness: 'ready',
      scopeClarity: 'clear'
    }
  })
  assert.deepEqual(edited.completeness, { completed: 11, total: 11, score: 100 })
  await call(
    'PATCH',
    `/briefs/${brief.id}/details`,
    { version: 1, details: { projectName: 'Stale' } },
    client,
    409
  )
  await call('GET', `/briefs/${brief.id}`, undefined, other, 404)
  const matches = await call('POST', '/freelancers/matches', {
    briefId: brief.id,
    currency: 'INR',
    sort: 'match'
  })
  assert.equal(matches[0].id, freelancer)
  assert.deepEqual(matches[0].factors.find((f) => f.name === 'skills').matches, ['react'])
  for (const sort of ['price', 'location', 'rating'])
    assert.ok((await call('POST', '/freelancers/matches', { skills: ['Figma'], sort })).length >= 2)
  const request = await requestProject(call, brief.id)
  await call('PATCH', `/requests/${request.id}`, { status: 'accepted' }, otherFreelancer, 404)
  await call('PATCH', `/requests/${request.id}`, { status: 'accepted' }, client, 403)
  assert.equal((await call('GET', '/requests', undefined, freelancer))[0].id, request.id)
  assert.equal((await call('GET', '/admin/overview', undefined, admin)).pendingProjectRequests, 1)
  const accepted = await call(
    'PATCH',
    `/requests/${request.id}`,
    { status: 'accepted' },
    freelancer
  )
  const projectId = accepted.projectId,
    projectPath = `/projects/${projectId}`
  await call('PATCH', `/requests/${request.id}`, { status: 'accepted' }, freelancer, 409)
  assert.equal((await call('GET', '/projects')).length, 1)
  assert.equal((await call('GET', '/projects', undefined, freelancer)).length, 1)
  assert.equal((await call('GET', '/projects', undefined, other)).length, 0)
  await call('GET', projectPath, undefined, other, 404)
  await call('POST', `${projectPath}/payment`, { method: 'UPI', confirmed: true }, freelancer, 403)
  await call('POST', `${projectPath}/payment`, { method: 'UPI' }, client, 400)
  const payment = await call('POST', `${projectPath}/payment`, { method: 'UPI', confirmed: true })
  assert.ok(payment.simulated)
  assert.equal(
    (await call('POST', `${projectPath}/payment`, { method: 'UPI', confirmed: true })).id,
    payment.id
  )
  await call('POST', `${projectPath}/payment`, { method: 'NEFT', confirmed: true }, client, 409)
  const milestones = await call('GET', `${projectPath}/milestones`, undefined, freelancer)
  assert.equal(milestones.length, 2)
  assert.equal(milestones[1].targetDate, '2027-01-21')
  await call(
    'PATCH',
    `${projectPath}/milestones/${milestones[0].id}`,
    { completed: true },
    freelancer
  )
  assert.equal((await call('GET', projectPath)).progress, 50)
  const extra = await call(
    'POST',
    `${projectPath}/milestones`,
    { title: 'Testing', targetDate: '2027-01-20' },
    freelancer,
    201
  )
  await call('DELETE', `${projectPath}/milestones/${extra.id}`, undefined, freelancer)
  await call('PATCH', `${projectPath}/progress`, { progress: 75 }, freelancer)
  assert.equal((await call('GET', projectPath)).progress, 75)
  await call('POST', '/messages', { briefId: brief.id, message: 'Hello' }, client, 404)
  const chat = await call(
    'POST',
    '/requests',
    { type: 'chat', briefId: brief.id, freelancerId: freelancer },
    client,
    201
  )
  await call('PATCH', `/requests/${chat.id}`, { status: 'accepted' }, freelancer)
  assert.equal((await call('GET', '/conversations', undefined, freelancer)).length, 1)
  const message = await call(
    'POST',
    '/messages',
    { briefId: brief.id, message: 'Hello', senderId: other },
    client,
    201
  )
  assert.equal(message.senderId, client)
  await call('POST', '/messages', { briefId: brief.id, message: 'Reply' }, freelancer, 201)
  assert.equal((await call('GET', `/messages/${brief.id}`, undefined, freelancer)).length, 2)
  await call('GET', `/messages/${brief.id}`, undefined, other, 404)
  await call('POST', `${projectPath}/rating`, { score: 5 }, client, 409)
  await call('POST', `${projectPath}/delivery`, { link: 'javascript:alert(1)' }, freelancer, 400)
  await call(
    'POST',
    `${projectPath}/delivery`,
    { link: 'https://example.com/delivery' },
    freelancer
  )
  assert.equal(
    (await call('POST', `${projectPath}/review`, { decision: 'request_changes' })).status,
    'active'
  )
  await call('POST', `${projectPath}/delivery`, { link: 'https://example.com/final' }, freelancer)
  assert.equal(
    (await call('POST', `${projectPath}/review`, { decision: 'accept' })).status,
    'completed'
  )
  await call('POST', `${projectPath}/rating`, { score: 4, comment: 'Good work' })
  await call('POST', `${projectPath}/rating`, { score: 5, comment: 'Excellent' })
  assert.equal((await call('GET', `${projectPath}/rating`)).score, 5)
  assert.equal((await call('GET', `/freelancers/${freelancer}`)).rating, 5)
  const verification = await call(
    'POST',
    '/verifications',
    { documents: ['resume', 'identity_document'] },
    freelancer,
    201
  )
  await call('POST', `/admin/verifications/${verification.id}/approve`, {}, freelancer, 403)
  assert.equal(
    (await call('GET', '/admin/verifications?status=pending', undefined, admin)).length,
    1
  )
  await call('POST', `/admin/verifications/${verification.id}/approve`, {}, admin)
  assert.equal((await call('GET', `/freelancers/${freelancer}`)).verified, true)
  const currentMonth = new Date().toISOString().slice(0, 7),
    date = `${currentMonth}-01`
  await call('POST', '/hours', { projectId, hours: 2, date }, client, 201)
  await call('POST', '/hours', { projectId, hours: 3.5, date }, freelancer, 201)
  const overview = await call('GET', `/admin/overview?month=${currentMonth}`, undefined, admin)
  assert.equal(overview.completedProjects, 1)
  assert.equal(overview.activeProjects, 0)
  assert.equal(overview.loggedHours, 5.5)
  assert.equal(
    overview.chart.reduce((sum, d) => sum + d.completed, 0),
    1
  )
  assert.equal(
    (await call('GET', `/admin/overview?month=${currentMonth}&role=freelancer`, undefined, admin))
      .loggedHours,
    3.5
  )
  const notifications = await call('GET', '/notifications', undefined, freelancer)
  assert.ok(notifications.some((n) => n.type === 'chat'))
  assert.ok(notifications.some((n) => n.type === 'verification'))
  await call('PATCH', `/notifications/${notifications[0].id}`, {}, client, 404)
  await call('PATCH', `/notifications/${notifications[0].id}`, {}, freelancer)
  await call('POST', '/notifications/read-all', {}, freelancer)
  assert.ok((await call('GET', '/notifications', undefined, freelancer)).every((n) => n.read))
})

test('declines, verification rejection, cancellation, other payment methods and CRUD', async (t) => {
  const call = api(t)
  const brief = await createBrief(call)
  const request = await requestProject(call, brief.id)
  await call('PATCH', `/requests/${request.id}`, { status: 'declined' }, freelancer)
  assert.equal((await call('GET', '/projects')).length, 0)
  for (const [method, target] of [
    ['NEFT', freelancer],
    ['Razorpay', otherFreelancer]
  ]) {
    const request = await requestProject(call, brief.id, client, target)
    const accepted = await call('PATCH', `/requests/${request.id}`, { status: 'accepted' }, target)
    assert.equal(
      (await call('POST', `/projects/${accepted.projectId}/payment`, { method, confirmed: true }))
        .method,
      method
    )
    await call('DELETE', '/freelancers/me', undefined, target, 409)
  }
  const v = await call('POST', '/verifications', { documents: ['resume'] }, freelancer, 201)
  await call('POST', `/admin/verifications/${v.id}/reject`, {}, admin)
  assert.equal(
    (await call('GET', `/verifications/${v.id}`, undefined, freelancer)).status,
    'rejected'
  )
  const v2 = await call(
    'POST',
    '/verifications',
    { documents: ['identity_document'] },
    freelancer,
    201
  )
  await call('DELETE', `/verifications/${v2.id}`, undefined, freelancer)
  assert.equal(
    (await call('GET', `/verifications/${v2.id}`, undefined, freelancer)).status,
    'cancelled'
  )
  await call(
    'POST',
    '/requests',
    { type: 'chat', briefId: brief.id, freelancerId: freelancer },
    other,
    404
  )
  const chat = await call(
    'POST',
    '/requests',
    { type: 'chat', briefId: brief.id, freelancerId: freelancer },
    client,
    201
  )
  await call('PATCH', `/requests/${chat.id}`, { status: 'declined' }, freelancer)
  await call('POST', '/messages', { briefId: brief.id, message: 'Denied' }, client, 404)
})

test('multilingual project analysis preserves original evidence and localizes questions', async (t) => {
  const call = api(t)
  for (const [language, request, deliverable, scope] of [
    ['hi', 'वेबसाइट बनाना है, संपर्क फॉर्म, 3 सप्ताह, 20000 रुपये', 'वेबसाइट', 'संपर्क फॉर्म'],
    [
      'gu',
      'વેબસાઇટ બનાવવું છે, સંપર્ક ફોર્મ, 3 અઠવાડિયાં, 20000 રૂપિયા',
      'વેબસાઇટ',
      'સંપર્ક ફોર્મ'
    ],
    ['mr', 'वेबसाईट तयार करायचे, संपर्क फॉर्म, 3 आठवडे, 20000 रुपये', 'वेबसाईट', 'संपर्क फॉर्म']
  ]) {
    const b = await call('POST', '/analyze', { request, language })
    assert.equal(b.original_request, request)
    assert.equal(b.deliverable, deliverable)
    assert.equal(b.language, language)
    assert.ok(b.requirements.find((r) => r.category === 'scope').evidence.includes(scope))
    assert.ok(
      b.requirements.find((r) => r.category === 'budget').evidence.some((q) => request.includes(q))
    )
    assert.ok(b.questions.length)
    assert.ok(/[^\x00-\x7F]/.test(b.questions[0].question))
  }
  await call('POST', '/analyze', { request: 'Website', language: 'xx' }, client, 400)
  assert.equal((await call('GET', '/languages')).length, 4)
  assert.equal((await call('GET', '/sample-prompts')).length, 3)
})

test('workspace state persists and rolls back failed mutations', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-'))
  const filename = path.join(dir, 'test.sqlite')
  let db = local(filename)
  try {
    await db.workspaceChange((s) => {
      s.notifications.push({ id: 'persisted' })
    })
    await assert.rejects(
      db.workspaceChange((s) => {
        s.notifications.push({ id: 'aborted' })
        throw Error('fail')
      })
    )
    db.close()
    db = local(filename)
    assert.deepEqual((await db.workspaceRead()).notifications, [{ id: 'persisted' }])
  } finally {
    db.close()
    fs.unlinkSync(filename)
    fs.rmdirSync(dir)
  }
})

test('cloud workspace uses server-only credential, verified roles and compare-and-swap retries', async (t) => {
  const config = {
    STORAGE: 'supabase',
    SUPABASE_URL: 'https://example.invalid',
    SUPABASE_PUBLISHABLE_KEY: 'public-test',
    SUPABASE_SERVICE_ROLE_KEY: 'server-test'
  }
  let row = { id: 1, version: 1, payload: emptyState() },
    collision = true
  const mock = async (url, options) => {
    if (url.pathname === '/auth/v1/user') {
      assert.equal(options.headers.apikey, 'public-test')
      const token = options.headers.Authorization.slice(7)
      const role = token === 'admin-token' ? 'admin' : 'client'
      return {
        ok: true,
        json: async () => ({
          id: token,
          email_confirmed_at: '2027-01-01',
          app_metadata: { workspace_role: role },
          user_metadata: { workspace_role: 'admin' }
        })
      }
    }
    assert.equal(url.pathname, '/rest/v1/unvague_workspace_state')
    assert.equal(options.headers.apikey, 'server-test')
    if (options.method === 'PATCH') {
      if (collision) {
        collision = false
        row.version++
        return { ok: true, json: async () => [] }
      }
      assert.equal(url.searchParams.get('version'), `eq.${row.version}`)
      row = { id: 1, ...JSON.parse(options.body) }
    }
    return { ok: true, json: async () => [structuredClone(row)] }
  }
  const call = api(t, cloud(config, mock), config)
  await call('POST', '/session', {}, 'client-token')
  assert.equal(row.payload.users.length, 1)
  assert.equal(row.version, 3)
  await call('GET', '/admin/overview', undefined, 'client-token', 403)
  assert.equal((await call('GET', '/admin/overview', undefined, 'admin-token')).clients, 1)
})

test('concurrent approvals cannot create duplicate projects or payments', async (t) => {
  const store = local(':memory:')
  const call = api(t, store)
  const b = await createBrief(call),
    r = await requestProject(call, b.id)
  const result = await Promise.allSettled([
    call('PATCH', `/requests/${r.id}`, { status: 'accepted' }, freelancer),
    call('PATCH', `/requests/${r.id}`, { status: 'accepted' }, freelancer)
  ])
  assert.equal(result.filter((x) => x.status === 'fulfilled').length, 1)
  assert.match(result.find((x) => x.status === 'rejected').reason.message, /409/)
  const [p] = await call('GET', '/projects')
  const payments = await Promise.all([
    call('POST', `/projects/${p.id}/payment`, { method: 'UPI', confirmed: true }),
    call('POST', `/projects/${p.id}/payment`, { method: 'UPI', confirmed: true })
  ])
  assert.equal(payments[0].id, payments[1].id)
  const state = await store.workspaceRead()
  assert.equal(state.projects.length, 1)
  assert.equal(state.notifications.filter((n) => n.type === 'payment').length, 1)
})

test('profile deletion, rating deletion, automatic budget matching and input validation', async (t) => {
  const call = api(t)
  await call('DELETE', '/freelancers/me', undefined, otherFreelancer)
  await call('GET', '/freelancers/me', undefined, otherFreelancer, 404)
  await call('PATCH', '/freelancers/me', { ...profile, min: 50000, max: 100000 }, otherFreelancer)
  const b = await createBrief(call)
  const results = await call('POST', '/freelancers/matches', { briefId: b.id })
  assert.deepEqual(
    results.map((x) => x.id),
    [freelancer]
  )
  assert.ok(results[0].factors.some((f) => f.name === 'budget'))
  await call('POST', '/freelancers/matches', { skills: 42 }, client, 400)
  await call('POST', '/freelancers/matches', { availableOnly: 'yes' }, client, 400)
  await call('PATCH', '/freelancers/me', { min: 100000, max: 500 }, freelancer, 400)
  const request = await requestProject(call, b.id)
  const accepted = await call(
    'PATCH',
    `/requests/${request.id}`,
    { status: 'accepted' },
    freelancer
  )
  const p = `/projects/${accepted.projectId}`
  await call('POST', p + '/delivery', { link: 'https://example.com/delivery' }, freelancer)
  await call('POST', p + '/review', { decision: 'accept' })
  await call('POST', p + '/rating', { score: 4 })
  await call('DELETE', p + '/rating', undefined, other, 404)
  await call('DELETE', p + '/rating')
  assert.equal(await call('GET', p + '/rating'), null)
  assert.equal((await call('GET', `/freelancers/${freelancer}`)).rating, 0)
  await call('DELETE', '/freelancers/me', undefined, freelancer)
  assert.equal((await call('GET', p)).freelancer, 'Demo Freelancer')
})
