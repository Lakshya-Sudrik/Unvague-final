const { fail } = require('./store')
const fields = [
  'projectName',
  'description',
  'category',
  'skills',
  'deliverables',
  'deadline',
  'budget',
  'duration',
  'references',
  'contentReadiness',
  'scopeClarity'
]
const lists = new Set(['skills', 'deliverables', 'references'])
const locales = ['en', 'hi', 'gu', 'mr']
function language(value = 'en') {
  if (!locales.includes(value)) fail(400, 'Language must be en, hi, gu or mr')
  return value
}
function derive(brief) {
  const confirmed = (category) =>
    brief.requirements.find((r) => r.category === category && r.status === 'Confirmed')
  const scope = confirmed('scope'),
    deadline = confirmed('deadline'),
    technical = confirmed('technical'),
    budget = confirmed('budget')
  return {
    projectName: brief.deliverable
      ? brief.deliverable[0].toUpperCase() + brief.deliverable.slice(1)
      : null,
    description: brief.original_request,
    category: brief.project_type === 'general' ? null : brief.project_type,
    skills: technical?.evidence || [],
    deliverables: [...new Set([brief.deliverable, ...(scope?.evidence || [])].filter(Boolean))],
    deadline:
      deadline?.evidence.find(
        (x) =>
          !/(?:days?|weeks?|months?|दिन|सप्ताह|हफ्ते|महीने|દિવસ|અઠવાડિયાં|મહિના|आठवडे|महिने)/iu.test(
            x
          )
      ) || null,
    budget: budget?.text || null,
    duration:
      deadline?.evidence.find((x) =>
        /(?:days?|weeks?|months?|दिन|सप्ताह|हफ्ते|महीने|દિવસ|અઠવાડિયાં|મહિના|आठवडे|महिने)/iu.test(x)
      ) || null,
    references: brief.original_request.match(/https?:\/\/[^\s<>]+/gi) || [],
    contentReadiness: confirmed('content')?.text || null,
    scopeClarity: scope ? 'clear' : null
  }
}
function structured(brief) {
  const detail = { ...derive(brief), ...brief.structured_overrides }
  const completed = fields.filter((k) =>
    Array.isArray(detail[k])
      ? detail[k].length > 0
      : detail[k] !== null && detail[k] !== undefined && detail[k] !== ''
  ).length
  return {
    ...brief,
    language: language(brief.language),
    structured_brief: detail,
    completeness: {
      completed,
      total: fields.length,
      score: Math.round((100 * completed) / fields.length)
    }
  }
}
function validateDetails(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length)
    fail(400, 'Provide structured brief details')
  const result = {}
  for (const [key, value] of Object.entries(input)) {
    if (!fields.includes(key)) fail(400, 'Unknown brief detail: ' + key)
    if (value === null) {
      result[key] = lists.has(key) ? [] : null
      continue
    }
    if (lists.has(key)) {
      if (
        !Array.isArray(value) ||
        value.length > 40 ||
        value.some(
          (v) => typeof v !== 'string' || !v.trim() || v.length > (key === 'skills' ? 80 : 500)
        )
      )
        fail(400, 'Invalid list: ' + key)
      result[key] = [...new Set(value.map((v) => v.trim()))]
    } else if (key === 'budget' && typeof value === 'number') {
      if (!Number.isFinite(value) || value < 0 || value > 1e9) fail(400, 'Invalid budget')
      result[key] = value
    } else {
      const max = key === 'description' ? 8000 : 500
      if (typeof value !== 'string' || value.length > max) fail(400, 'Invalid text: ' + key)
      result[key] = value.trim() || null
    }
  }
  return result
}
function budgetCriteria(value, preferredCurrency) {
  if (typeof value === 'number' && preferredCurrency)
    return { budget: value, currency: preferredCurrency }
  if (typeof value !== 'string') return {}
  const normalized = value.replace(/[०-९૦-૯]/gu, (digit) =>
    String(digit.codePointAt(0) - (digit.codePointAt(0) >= 0x0ae6 ? 0x0ae6 : 0x0966))
  )
  const unit = /₹|\b(?:INR|Rs\.?|rupees)\b|रुपये|रुपए|रु\.?|રૂપિયા|રૂ\.?/iu.test(normalized)
    ? 'INR'
    : /\$|\b(?:USD|dollars)\b/i.test(normalized)
      ? 'USD'
      : /€|\bEUR\b/i.test(normalized)
        ? 'EUR'
        : /£|\bGBP\b/i.test(normalized)
          ? 'GBP'
          : preferredCurrency
  const amounts = [...normalized.matchAll(/\d[\d,]*(?:\.\d+)?[kK]?/g)]
  if (!unit || amounts.length !== 1 || (preferredCurrency && unit !== preferredCurrency)) return {}
  const amount = amounts[0][0],
    budget = Number(amount.replace(/[,kK]/g, '')) * (/[kK]$/.test(amount) ? 1000 : 1)
  return Number.isFinite(budget) && budget >= 0 ? { budget, currency: unit } : {}
}
module.exports = { structured, validateDetails, language, fields, budgetCriteria }
