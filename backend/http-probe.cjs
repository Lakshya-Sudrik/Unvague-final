const { createApp } = require('./src/app')
const { local } = require('./src/store')
const { once } = require('node:events')
const assert = require('node:assert/strict')
;(async () => {
  const app = createApp({}, local(':memory:'))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  async function call(path, method = 'GET', body, actor = 'local-demo', expected = 200) {
    const response = await fetch(base + path, {
      method,
      headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(3000)
    })
    const result = await response.json()
    assert.equal(response.status, expected, JSON.stringify(result))
    return result
  }
  try {
    console.log('Health', await call('/health'))
    const brief = await call(
      '/briefs',
      'POST',
      { request: 'Website with login and checkout ASAP' },
      'local-demo',
      201
    )
    console.log('Brief created', brief.id, 'completeness', brief.completeness)
    const match = await call('/freelancers/matches', 'POST', { skills: ['React'], sort: 'match' })
    assert.equal(match[0].id, 'demo-freelancer')
    const chat = await call(
      '/requests',
      'POST',
      { briefId: brief.id, freelancerId: match[0].id, type: 'chat' },
      'local-demo',
      201
    )
    await call('/requests/' + chat.id, 'PATCH', { status: 'accepted' }, 'demo-freelancer')
    await call('/messages', 'POST', { briefId: brief.id, message: 'Hello' }, 'local-demo', 201)
    console.log(
      'Messages',
      (await call('/messages/' + brief.id, 'GET', undefined, 'demo-freelancer')).length
    )
    const verification = await call(
      '/verifications',
      'POST',
      { documents: ['resume'] },
      'demo-freelancer',
      201
    )
    await call('/admin/verifications/' + verification.id + '/approve', 'POST', {}, 'demo-admin')
    console.log('Admin overview', await call('/admin/overview', 'GET', undefined, 'demo-admin'))
    console.log('Workspace HTTP probe passed')
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    app.locals.close()
  }
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
