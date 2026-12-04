import { timingSafeEqual, createHash } from 'node:crypto'

const digest = value => createHash('sha256').update(value).digest()
let nextCall = 0

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).end()
  const secret = process.env.TOP_LITE_PILOT_CODE
  if (!secret || !process.env.OPENAI_API_KEY) return res.status(503).end('Voice pilot is not configured.')
  if (!timingSafeEqual(digest(req.headers.authorization || ''), digest('Bearer ' + secret))) return res.status(403).end('Pilot code required.')
  const offer = req.body
  if (typeof offer !== 'string' || offer.length > 64000 || !offer.startsWith('v=0')) return res.status(400).end('Invalid call offer.')
  if (Date.now() < nextCall) return res.status(429).end('Please wait before starting another call.')
  nextCall = Date.now() + 15000
  const form = new FormData()
  form.set('sdp', offer)
  form.set('session', JSON.stringify({
    type: 'realtime', model: process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime',
    instructions: 'You are STORM, a calm language practice companion. Keep replies brief. Allow learners time to finish. Practise Fakaalofa lahi atu (hello) and Ko e fano a koe ki fe? (where are you going?). Ask for clarification if uncertain. Never invent translations or claim educator approval.',
    audio: { input: { turn_detection: { type: 'semantic_vad', eagerness: 'low', interrupt_response: true } }, output: { voice: 'marin' } }
  }))
  try {
    const reply = await fetch('https://api.openai.com/v1/realtime/calls', {method:'POST', headers:{Authorization:'Bearer ' + process.env.OPENAI_API_KEY}, body:form, signal:AbortSignal.timeout(20000)})
    if (!reply.ok) return res.status(502).end('Voice service unavailable.')
    res.setHeader('Content-Type','application/sdp')
    return res.status(200).end(await reply.text())
  } catch { return res.status(502).end('Voice service unavailable.') }
}
