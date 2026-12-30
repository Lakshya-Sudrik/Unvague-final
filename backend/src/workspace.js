const { fail } = require('./store')
const { rank } = require('./matching')
const { structured, budgetCriteria } = require('./details')
const { randomUUID } = require('node:crypto')
const now = () => new Date().toISOString()
const demoUsers = [
  { id: 'local-demo', role: 'client', name: 'Demo Client' },
  { id: 'demo-freelancer', role: 'freelancer', name: 'Demo Freelancer' },
  { id: 'demo-admin', role: 'admin', name: 'Demo Admin' },
  { id: 'demo-client-2', role: 'client', name: 'Second Demo Client' },
  { id: 'demo-freelancer-2', role: 'freelancer', name: 'Second Demo Freelancer' }
]
const demoProfiles = [
  {
    id: 'demo-freelancer',
    fullName: 'Demo Freelancer',
    bio: 'Web and interface design',
    skills: ['React', 'Figma'],
    styles: ['minimalist'],
    portfolio: [],
    location: 'Ahmedabad',
    min: 5000,
    max: 50000,
    hourlyRate: 500,
    currency: 'INR',
    available: true
  },
  {
    id: 'demo-freelancer-2',
    fullName: 'Second Demo Freelancer',
    bio: 'Branding and application development',
    skills: ['Flutter', 'Figma'],
    styles: ['corporate'],
    portfolio: [],
    location: 'Mumbai',
    min: 10000,
    max: 60000,
    hourlyRate: 750,
    currency: 'INR',
    available: true
  }
]
const emptyState = () => ({
  users: [],
  profiles: [],
  requests: [],
  projects: [],
  messages: [],
  ratings: [],
  verifications: [],
  notifications: [],
  hours: []
})
const text = (value, max = 500) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    fail(400, `Expected text of 1–${max} characters`)
  return value.trim()
}
const number = (value, min, max) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    fail(400, `Expected a number from ${min} to ${max}`)
  return value
}
const choice = (value, options) => {
  if (!options.includes(value)) fail(400, `Expected one of ${options.join(', ')}`)
  return value
}
const array = (value, max = 40, length = 80) => {
  if (!Array.isArray(value) || value.length > max) fail(400, `Expected up to ${max} entries`)
  return [...new Set(value.map((v) => text(v, length)))]
}
const currency = (value) => {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value))
    fail(400, 'Expected three-letter currency')
  return value
}
const date = (value) => {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    fail(400, 'Expected a valid YYYY-MM-DD date')
  return value
}
const link = (value) => {
  let url
  try {
    url = new URL(text(value, 2000))
  } catch {
    fail(400, 'Invalid delivery URL')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    fail(400, 'Use an HTTP or HTTPS URL')
  return url.href
}
const uuid = (value) => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))
    fail(400, 'Invalid brief ID')
  return value
}
const find = (items, id) => items.find((x) => x.id === id) || fail(404, 'Record not found')
const role = (actor, ...roles) => {
  if (!roles.includes(actor.role)) fail(403, 'Workspace role denied')
}
const participant = (actor, record) => {
  if (![record.clientId, record.freelancerId].includes(actor.id)) fail(404, 'Record not found')
}
const notify = (s, userId, type, recordId, message) =>
  s.notifications.push({
    id: randomUUID(),
    userId,
    type,
    recordId,
    message,
    read: false,
    createdAt: now()
  })
function actorFor(owner) {
  if (typeof owner === 'string')
    return (
      demoUsers.find((x) => x.id === owner) || { id: owner, role: 'client', name: 'Local Client' }
    )
  return { id: owner.id, role: owner.role || 'client', name: owner.name || 'User' }
}
const publicProfile = (s, p) => {
  const ratings = s.ratings.filter((r) => r.freelancerId === p.id)
  return {
    ...p,
    rating: ratings.length ? ratings.reduce((sum, r) => sum + r.score, 0) / ratings.length : 0,
    ratingCount: ratings.length,
    totalProjects: s.projects.filter((x) => x.freelancerId === p.id && x.status === 'completed')
      .length,
    verified: s.verifications.some((v) => v.freelancerId === p.id && v.status === 'approved')
  }
}
function registerWorkspace(app, db, wrap) {
  const get = (path, fn) =>
    app.get(
      '/api' + path,
      wrap(async (req, res) => {
        const actor = actorFor(req.owner)
        res.json(fn(await db.workspaceRead(), actor, req))
      })
    )
  const change = (method, path, fn, status = 200) =>
    app[method](
      '/api' + path,
      wrap(async (req, res) => {
        const actor = actorFor(req.owner)
        const result = await db.workspaceChange((s) => {
          const existing = s.users.find((u) => u.id === actor.id)
          if (existing) Object.assign(existing, actor)
          else s.users.push(actor)
          return fn(s, actor, req)
        })
        res.status(status).json(result)
      })
    )
  get('/me', (s, a) => a)
  change('post', '/session', (s, a) => a)
  get('/freelancers', (s, a) => {
    role(a, 'client', 'freelancer', 'admin')
    return s.profiles.map((p) => publicProfile(s, p))
  })
  get('/freelancers/me', (s, a) => {
    role(a, 'freelancer')
    return publicProfile(s, find(s.profiles, a.id))
  })
  get('/freelancers/:id', (s, a, r) => publicProfile(s, find(s.profiles, r.params.id)))
  change('patch', '/freelancers/me', (s, a, r) => {
    role(a, 'freelancer')
    const b = r.body,
      previous = s.profiles.find((p) => p.id === a.id)
    const p = {
      ...previous,
      id: a.id,
      fullName: text(b.fullName ?? previous?.fullName ?? a.name, 100),
      professionalRole: text(b.professionalRole ?? previous?.professionalRole ?? "Freelancer", 100),
      bio: text(b.bio ?? previous?.bio ?? 'Freelancer', 2000),
      skills: array(b.skills ?? previous?.skills ?? []),
      styles: array(b.styles ?? previous?.styles ?? []),
      portfolio: array(b.portfolio ?? previous?.portfolio ?? [], 20, 2000),
      location: text(b.location ?? previous?.location ?? 'Unspecified', 100),
      min: number(b.min ?? previous?.min ?? 0, 0, 1e9),
      max: number(b.max ?? previous?.max ?? 0, 0, 1e9),
      hourlyRate: number(b.hourlyRate ?? previous?.hourlyRate ?? 0, 0, 1e9),
      currency: currency(b.currency ?? previous?.currency ?? 'INR'),
      available: b.available ?? previous?.available ?? true,
      updatedAt: now()
    }
    if (p.min > p.max || typeof p.available !== 'boolean')
      fail(400, 'Invalid price range or availability')
    if (previous) Object.assign(previous, p)
    else s.profiles.push(p)
    return publicProfile(s, p)
  })
  change('delete', '/freelancers/me', (s, a) => {
    role(a, 'freelancer')
    find(s.profiles, a.id)
    if (
      s.projects.some((p) => p.freelancerId === a.id && p.status !== 'completed') ||
      s.requests.some((r) => r.freelancerId === a.id && r.status === 'pending')
    )
      fail(409, 'Resolve active projects and pending requests first')
    s.profiles = s.profiles.filter((p) => p.id !== a.id)
    return { deleted: true }
  })
  app.post(
    '/api/freelancers/matches',
    wrap(async (req, res) => {
      const a = actorFor(req.owner)
      role(a, 'client')
      const s = await db.workspaceRead()
      const profiles = s.profiles.map((p) => publicProfile(s, p))
      let brief
      if (req.body.briefId !== undefined) {
        brief = await db.get(req.owner, uuid(req.body.briefId))
        if (!brief) fail(404, 'Brief not found')
      }
      const sort = choice(req.body.sort ?? 'match', ['match', 'price', 'location', 'rating'])
      if (req.body.currency !== undefined) currency(req.body.currency)

      const details = brief && structured(brief).structured_brief
      const estimated =
        req.body.budget === undefined ? budgetCriteria(details?.budget, req.body.currency) : {}
      const criteria = {
        ...estimated,
        ...req.body,
        skills: req.body.skills ?? details?.skills ?? []
      }
      criteria.profiles = profiles.filter(
        (p) => !criteria.currency || p.currency === criteria.currency
      )
      const matches = rank(criteria, {
        allowAvailabilityOnly: true,
        maxProfiles: Number.MAX_SAFE_INTEGER
      }).map((m) => ({ ...m, profile: find(profiles, m.id) }))
      if (sort === 'price')
        matches.sort(
          (a, b) =>
            a.profile.currency.localeCompare(b.profile.currency) || a.profile.min - b.profile.min
        )
      if (sort === 'location')
        matches.sort((a, b) => a.profile.location.localeCompare(b.profile.location))
      if (sort === 'rating') matches.sort((a, b) => b.profile.rating - a.profile.rating)
      res.json(matches)
    })
  )
  app.post(
    '/api/requests',
    wrap(async (req, res) => {
      const a = actorFor(req.owner)
      role(a, 'client')
      const b = req.body
      const briefId = uuid(b.briefId),
        stored = await db.get(req.owner, briefId)
      const brief = stored && structured(stored)
      if (!brief) fail(404, 'Brief not found')
      const type = choice(b.type, ['project', 'chat']),
        freelancerId = text(b.freelancerId, 100)
      const result = await db.workspaceChange((s) => {
        const known = s.users.find((u) => u.id === a.id)
        if (known) Object.assign(known, a)
        else s.users.push(a)
        const p = find(s.profiles, freelancerId)
        if (!p.available) fail(409, 'Freelancer is unavailable')
        if (
          s.requests.some(
            (r) =>
              r.briefId === briefId &&
              r.clientId === a.id &&
              r.freelancerId === freelancerId &&
              r.type === type &&
              r.status !== 'declined'
          )
        )
          fail(409, 'Request already exists')
        const r = {
          id: randomUUID(),
          type,
          briefId,
          clientId: a.id,
          clientName: a.name,
          freelancerId,
          freelancerName: p.fullName,
          status: 'pending',
          description: brief.structured_brief?.description || brief.original_request,
          projectName: brief.structured_brief?.projectName || brief.deliverable || 'Project',
          createdAt: now()
        }
        if (type === 'project') {
          r.amount = number(b.amount, 0, 1e9)
          r.currency = currency(b.currency)
          r.startDate = date(b.startDate)
          r.endDate = date(b.endDate)
          if (r.endDate < r.startDate) fail(400, 'End date must follow start date')
          r.deliverables = brief.structured_brief.deliverables
        }
        s.requests.push(r)
        notify(s, freelancerId, type, r.id, `New ${type} request`)
        return r
      })
      res.status(201).json(result)
    })
  )
  get('/requests', (s, a, r) => {
    role(a, 'client', 'freelancer')
    return s.requests.filter(
      (x) =>
        [x.clientId, x.freelancerId].includes(a.id) && (!r.query.type || x.type === r.query.type)
    )
  })
  change('patch', '/requests/:id', (s, a, r) => {
    role(a, 'freelancer')
    const request = find(s.requests, r.params.id)
    participant(a, request)
    if (request.status !== 'pending') fail(409, 'Request already decided')
    request.status = choice(r.body.status, ['accepted', 'declined'])
    request.decidedAt = now()
    if (request.type === 'project' && request.status === 'accepted') {
      const project = {
        id: randomUUID(),
        requestId: request.id,
        briefId: request.briefId,
        clientId: request.clientId,
        clientName: request.clientName || s.users.find(u => u.id === request.clientId)?.name || request.clientId,
        freelancerId: request.freelancerId,
        name: request.projectName,
        freelancerName: request.freelancerName,
        description: request.description,
        amount: request.amount,
        currency: request.currency,
        startDate: request.startDate,
        endDate: request.endDate,
        status: 'active',
        paymentStatus: 'unpaid',
        progress: 0,
        milestones: request.deliverables.map((title, index) => ({
          id: randomUUID(),
          title,
          completed: false,
          targetDate: new Date(
            Date.parse(request.startDate) +
              ((Date.parse(request.endDate) - Date.parse(request.startDate)) * (index + 1)) /
                request.deliverables.length
          )
            .toISOString()
            .slice(0, 10)
        })),
        createdAt: now()
      }
      s.projects.push(project)
      request.projectId = project.id
    }
    notify(s, request.clientId, request.type, request.id, `Request ${request.status}`)
    return request
  })
  const conversation = (s, a, briefId, freelancerId) => {
    const matches = s.requests.filter(
      (x) =>
        x.type === 'chat' &&
        x.status === 'accepted' &&
        x.briefId === briefId &&
        [x.clientId, x.freelancerId].includes(a.id) &&
        (!freelancerId || x.freelancerId === freelancerId)
    )
    if (matches.length !== 1)
      fail(
        matches.length ? 400 : 404,
        matches.length ? 'Specify freelancerId' : 'Accepted chat not found'
      )
    return matches[0]
  }
  get('/conversations', (s, a) => {
    role(a, 'client', 'freelancer')
    return s.requests.filter(
      (x) =>
        x.type === 'chat' && x.status === 'accepted' && [x.clientId, x.freelancerId].includes(a.id)
    )
  })
  get('/messages/:briefId', (s, a, r) => {
    const c = conversation(s, a, r.params.briefId, r.query.freelancerId)
    return s.messages.filter((m) => m.conversationId === c.id)
  })
  change(
    'post',
    '/messages',
    (s, a, r) => {
      const b = r.body,
        c = conversation(s, a, text(b.briefId, 100), b.freelancerId)
      const receiverId = a.id === c.clientId ? c.freelancerId : c.clientId
      const m = {
        id: randomUUID(),
        conversationId: c.id,
        briefId: c.briefId,
        senderId: a.id,
        receiverId,
        message: text(b.message, 4000),
        createdAt: now()
      }
      s.messages.push(m)
      notify(s, receiverId, 'chat', c.id, 'New message')
      return m
    },
    201
  )
  const project = (s, a, id) => {
    const p = find(s.projects, id)
    participant(a, p)
    return p
  }
  const active = (p) => {
    if (p.status !== 'active') fail(409, 'Project is not active')
  }
  const progress = (p) => {
    p.progress = p.milestones.length
      ? Math.round((100 * p.milestones.filter((m) => m.completed).length) / p.milestones.length)
      : 0
  }
  get('/projects', (s, a) =>
    s.projects
      .filter((p) => [p.clientId, p.freelancerId].includes(a.id))
      .map((p) => ({
        ...p,
        freelancer:
          s.profiles.find((f) => f.id === p.freelancerId)?.fullName ||
          p.freelancerName ||
          p.freelancerId
      }))
  )
  get('/projects/:id', (s, a, r) => {
    const p = project(s, a, r.params.id)
    return {
      ...p,
      freelancer:
        s.profiles.find((f) => f.id === p.freelancerId)?.fullName ||
        p.freelancerName ||
        p.freelancerId
    }
  })
  change('post', '/projects/:id/payment', (s, a, r) => {
    role(a, 'client')
    const p = project(s, a, r.params.id)
    const method = choice(r.body.method, ['UPI', 'Razorpay', 'NEFT'])
    if (p.paymentStatus === 'paid') {
      if (p.payment.method !== method) fail(409, 'Payment already confirmed')
      return p.payment
    }
    if (r.body.confirmed !== true) fail(400, 'Payment confirmation required')
    p.payment = {
      id: randomUUID(),
      method,
      amount: p.amount,
      currency: p.currency,
      status: 'paid',
      simulated: true,
      paidAt: now()
    }
    p.paymentStatus = 'paid'
    notify(s, p.freelancerId, 'payment', p.id, 'Simulated payment confirmed')
    return p.payment
  })
  get('/projects/:id/milestones', (s, a, r) => project(s, a, r.params.id).milestones)
  change(
    'post',
    '/projects/:id/milestones',
    (s, a, r) => {
      role(a, 'freelancer')
      const p = project(s, a, r.params.id)
      active(p)
      const m = {
        id: randomUUID(),
        title: text(r.body.title),
        description: r.body.description == null ? '' : text(r.body.description, 2000),
        targetDate: r.body.targetDate == null ? null : date(r.body.targetDate),
        completed: false
      }
      p.milestones.push(m)
      progress(p)
      return m
    },
    201
  )
  change('patch', '/projects/:id/milestones/:milestoneId', (s, a, r) => {
    role(a, 'freelancer')
    const p = project(s, a, r.params.id)
    active(p)
    const m = find(p.milestones, r.params.milestoneId),
      b = r.body
    if (b.completed !== undefined) {
      if (typeof b.completed !== 'boolean') fail(400, 'Expected boolean')
      m.completed = b.completed
    }
    if (b.title !== undefined) m.title = text(b.title)
    if (b.targetDate !== undefined) m.targetDate = date(b.targetDate)
    if (b.description !== undefined) m.description = text(b.description, 2000)
    progress(p)
    notify(s, p.clientId, 'project', p.id, 'Milestone updated')
    return m
  })
  change('delete', '/projects/:id/milestones/:milestoneId', (s, a, r) => {
    role(a, 'freelancer')
    const p = project(s, a, r.params.id)
    active(p)
    find(p.milestones, r.params.milestoneId)
    p.milestones = p.milestones.filter((m) => m.id !== r.params.milestoneId)
    progress(p)
    return { deleted: true }
  })
  change('patch', '/projects/:id/progress', (s, a, r) => {
    role(a, 'freelancer')
    const p = project(s, a, r.params.id)
    active(p)
    p.progress = number(r.body.progress, 0, 100)
    notify(s, p.clientId, 'project', p.id, 'Project progress updated')
    return p
  })
  change('post', '/projects/:id/delivery', (s, a, r) => {
    role(a, 'freelancer')
    const p = project(s, a, r.params.id)
    active(p)
    p.delivery = { link: link(r.body.link), submittedAt: now(), ...(r.body.note ? {note: text(r.body.note, 2000)} : {}) }
    p.status = 'review'
    p.progress = 100
    notify(s, p.clientId, 'project', p.id, 'Work submitted for review')
    return p
  })
  change('post', '/projects/:id/review', (s, a, r) => {
    role(a, 'client')
    const p = project(s, a, r.params.id)
    if (p.status !== 'review') fail(409, 'No delivery awaiting review')
    const decision = choice(r.body.decision, ['accept', 'request_changes'])
    p.status = decision === 'accept' ? 'completed' : 'active'
    if (decision === 'accept') {
      p.completedAt = now()
      p.milestones.forEach((m) => (m.completed = true))
    } else progress(p)
    p.delivery.review = {
      decision,
      comment: r.body.comment == null ? '' : text(r.body.comment, 2000),
      reviewedAt: now()
    }
    notify(s, p.freelancerId, 'project', p.id, `Delivery ${decision}`)
    return p
  })
  change('post', '/projects/:id/rating', (s, a, r) => {
    role(a, 'client')
    const p = project(s, a, r.params.id)
    if (p.status !== 'completed') fail(409, 'Complete project before rating')
    const score = number(r.body.score, 1, 5)
    if (!Number.isInteger(score)) fail(400, 'Rating must be an integer')
    const existing = s.ratings.find((x) => x.projectId === p.id)
    const rating = {
      id: existing?.id || randomUUID(),
      projectId: p.id,
      clientId: a.id,
      freelancerId: p.freelancerId,
      score,
      comment: r.body.comment == null ? '' : text(r.body.comment, 2000),
      updatedAt: now()
    }
    if (existing) Object.assign(existing, rating)
    else s.ratings.push(rating)
    notify(s, p.freelancerId, 'rating', p.id, 'Project rating submitted')
    return rating
  })
  change('delete', '/projects/:id/rating', (s, a, r) => {
    role(a, 'client')
    const p = project(s, a, r.params.id)
    const rating = s.ratings.find((x) => x.projectId === p.id)
    if (!rating) fail(404, 'Rating not found')
    s.ratings = s.ratings.filter((x) => x.id !== rating.id)
    return { deleted: true }
  })
  get('/projects/:id/rating', (s, a, r) => {
    const p = project(s, a, r.params.id)
    return s.ratings.find((x) => x.projectId === p.id) || null
  })
  change(
    'post',
    '/verifications',
    (s, a, r) => {
      role(a, 'freelancer')
      find(s.profiles, a.id)
      if (
        s.verifications.some(
          (v) => v.freelancerId === a.id && ['pending', 'approved'].includes(v.status)
        )
      )
        fail(409, 'Verification already pending or approved')
      const documents = array(r.body.documents, 2, 30)
      if (!documents.length || documents.some((d) => !['resume', 'identity_document'].includes(d)))
        fail(400, 'Select resume or identity_document')
      const v = {
        id: randomUUID(),
        freelancerId: a.id,
        documents,
        status: 'pending',
        createdAt: now()
      }
      s.verifications.push(v)
      for (const admin of s.users.filter((u) => u.role === 'admin'))
        notify(s, admin.id, 'verification', v.id, 'Verification requested')
      return v
    },
    201
  )
  get('/verifications', (s, a) => {
    role(a, 'freelancer')
    return s.verifications.filter((v) => v.freelancerId === a.id)
  })
  get('/verifications/:id', (s, a, r) => {
    role(a, 'freelancer')
    const v = find(s.verifications, r.params.id)
    if (v.freelancerId !== a.id) fail(404, 'Verification not found')
    return v
  })
  change('delete', '/verifications/:id', (s, a, r) => {
    role(a, 'freelancer')
    const v = find(s.verifications, r.params.id)
    if (v.freelancerId !== a.id) fail(404, 'Verification not found')
    if (v.status !== 'pending') fail(409, 'Only pending verification can be cancelled')
    v.status = 'cancelled'
    return v
  })
  get('/admin/verifications', (s, a, r) => {
    role(a, 'admin')
    return s.verifications.filter((v) => !r.query.status || v.status === r.query.status)
  })
  for (const [action, status] of [
    ['approve', 'approved'],
    ['reject', 'rejected']
  ])
    change('post', `/admin/verifications/:id/${action}`, (s, a, r) => {
      role(a, 'admin')
      const v = find(s.verifications, r.params.id)
      if (v.status !== 'pending') fail(409, 'Verification already reviewed')
      Object.assign(v, { status, reviewedBy: a.id, reviewedAt: now() })
      notify(s, v.freelancerId, 'verification', v.id, `Verification ${status}`)
      return v
    })
  get('/notifications', (s, a) => s.notifications.filter((n) => n.userId === a.id).reverse())
  change('patch', '/notifications/:id', (s, a, r) => {
    const n = find(s.notifications, r.params.id)
    if (n.userId !== a.id) fail(404, 'Notification not found')
    n.read = true
    return n
  })
  change('post', '/notifications/read-all', (s, a) => {
    s.notifications.filter((n) => n.userId === a.id).forEach((n) => (n.read = true))
    return { read: true }
  })
  change(
    'post',
    '/hours',
    (s, a, r) => {
      role(a, 'client', 'freelancer')
      const p = project(s, a, text(r.body.projectId, 100))
      const entry = {
        id: randomUUID(),
        projectId: p.id,
        userId: a.id,
        role: a.role,
        hours: number(r.body.hours, 0.01, 24),
        date: date(r.body.date),
        createdAt: now()
      }
      const total = s.hours
        .filter((h) => h.userId === a.id && h.date === entry.date)
        .reduce((n, h) => n + h.hours, 0)
      if (total + entry.hours > 24) fail(400, 'Daily hours exceed 24')
      s.hours.push(entry)
      return entry
    },
    201
  )
  get('/hours', (s, a) => s.hours.filter((h) => h.userId === a.id))
  get('/admin/overview', (s, a, r) => {
    role(a, 'admin')
    const month = r.query.month ?? now().slice(0, 7)
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      fail(400, 'Expected YYYY-MM')
    const filter = r.query.role ?? 'all'
    choice(filter, ['all', 'client', 'freelancer'])
    const completed = s.projects.filter((p) => p.status === 'completed')
    const monthProjects = completed.filter((p) => p.completedAt.startsWith(month))
    const days = new Date(
      Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)
    ).getUTCDate()
    const chart = Array.from({ length: days }, (_, i) => ({
      date: `${month}-${String(i + 1).padStart(2, '0')}`,
      completed: monthProjects.filter((p) =>
        p.completedAt.startsWith(`${month}-${String(i + 1).padStart(2, '0')}`)
      ).length
    }))
    const hours = s.hours.filter(
      (h) => h.date.startsWith(month) && (filter === 'all' || h.role === filter)
    )
    const users = new Map(
      [...s.users, ...(typeof r.owner === 'string' ? demoUsers : [])].map((u) => [u.id, u])
    )
    return {
      clients: [...users.values()].filter((u) => u.role === 'client').length,
      freelancers: [...users.values()].filter((u) => u.role === 'freelancer').length,
      activeProjects: s.projects.filter((p) => p.status !== 'completed').length,
      completedProjects: completed.length,
      pendingProjectRequests: s.requests.filter(
        (x) => x.type === 'project' && x.status === 'pending'
      ).length,
      pendingVerificationRequests: s.verifications.filter((v) => v.status === 'pending').length,
      month,
      chart,
      loggedHours: hours.reduce((n, h) => n + h.hours, 0),
      hours
    }
  })
}
module.exports = { registerWorkspace, emptyState, demoUsers, demoProfiles, actorFor }
