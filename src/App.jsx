import { startRealtimeVoice } from './services/realtimeVoice'
import { useEffect, useMemo, useRef, useState } from 'react'
import './styles/ocean-current.css'
import { Home, Layers, Mic, Square, History, Menu, Plus, X } from 'lucide-react'
import TopMark from './components/TopMark'
import LanguagePicker from './components/LanguagePicker'
import ModeToggle from './components/ModeToggle'
import StormOrb from './components/StormOrb'
import AvatarFace from './components/AvatarFace'
import Composer from './components/Composer'
import LiveKitVoiceSession from './components/LiveKitVoiceSession'
import { getSpeechRecognition, speak, stopSpeaking, synthesizeVoice } from './services/voice'
import { askStorm } from './services/stormAgent'
import { avatarConfig, avatarRuntimeConfigured, checkAvatarRuntime, renderAvatarAudio } from './services/avatar'


const stateLabels = {
  idle: 'Ready',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
}

export default function App() {
  const [page, setPage] = useState('home')
  const [language, setLanguage] = useState('niu')
  const [mode, setMode] = useState('chat')
  const [input, setInput] = useState('')
  const [messages, setMessages] = useState([])
  const [state, setState] = useState('idle')
  const [listening, setListening] = useState(false)
  const [voiceSession, setVoiceSession] = useState(false)
  const realtimeEnabled = import.meta.env.VITE_REALTIME_VOICE_ENABLED === 'true'
  const realtimeCall = useRef(null)
  const [voiceError, setVoiceError] = useState('')
  useEffect(() => () => realtimeCall.current?.abort(), [])
  const [showHistory, setShowHistory] = useState(false)
  const [avatarReady, setAvatarReady] = useState(false)
  const [avatarVideoUrl, setAvatarVideoUrl] = useState('')
  const recognitionRef = useRef(null)
  const messagesRef = useRef([])
  const responseIdRef = useRef(null)
  const voiceSessionRef = useRef(false)
  const stateRef = useRef('idle')
  const restartTimerRef = useRef(null)
  const sessionTimerRef = useRef(null)
  const avatarVideoRef = useRef('')
  const Recognition = useMemo(() => getSpeechRecognition(), [])
  const thinking = state === 'thinking'
  const liveKitVoiceEnabled = import.meta.env.VITE_LIVEKIT_VOICE_ENABLED === 'true'

  useEffect(() => {
    if (mode !== 'avatar') return
    if (!avatarRuntimeConfigured()) {
      setAvatarReady(false)
      return
    }
    const controller = new AbortController()
    checkAvatarRuntime(controller.signal).then((result) => setAvatarReady(Boolean(result.ready)))
    return () => controller.abort()
  }, [mode])

  useEffect(() => () => {
    if (avatarVideoRef.current) URL.revokeObjectURL(avatarVideoRef.current)
  }, [])

  function updateState(next) {
    stateRef.current = next
    setState(next)
  }

  function updateMessages(updater) {
    setMessages((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      messagesRef.current = next
      return next
    })
  }

  function setVoiceSessionActive(active) {
    voiceSessionRef.current = active
    setVoiceSession(active)
    if (sessionTimerRef.current) window.clearTimeout(sessionTimerRef.current)
    sessionTimerRef.current = null
    if (active) {
      const { sessionMs } = avatarConfig()
      sessionTimerRef.current = window.setTimeout(() => endVoiceSession(), Math.max(60_000, sessionMs))
    }
  }

  function clearRestartTimer() {
    if (restartTimerRef.current) window.clearTimeout(restartTimerRef.current)
    restartTimerRef.current = null
  }

  function scheduleListen(delay = 140) {
    clearRestartTimer()
    if (!voiceSessionRef.current) return
    restartTimerRef.current = window.setTimeout(() => startListening({ auto: true }), delay)
  }

  function setAvatarVideo(blob) {
    if (avatarVideoRef.current) URL.revokeObjectURL(avatarVideoRef.current)
    const url = URL.createObjectURL(blob)
    avatarVideoRef.current = url
    setAvatarVideoUrl(url)
  }

  async function speakWithAvatar(reply) {
    if (!avatarReady) return false
    try {
      const audioBlob = await synthesizeVoice(reply)
      const videoBlob = await renderAvatarAudio(audioBlob)
      setAvatarVideo(videoBlob)
      updateState('speaking')
      return true
    } catch {
      setAvatarReady(false)
      return false
    }
  }

  async function sendMessage(text = input, { speakReply = false } = {}) {
    const clean = text.trim()
    if (!clean || stateRef.current === 'thinking') return

    clearRestartTimer()
    stopSpeaking()
    updateMessages((prev) => [...prev, { role: 'user', text: clean }])
    setInput('')
    updateState('thinking')

    const result = await askStorm({
      message: clean,
      previousResponseId: responseIdRef.current,
      allowWeb: true,
    })

    if (result.responseId) responseIdRef.current = result.responseId

    const reply = result.text
    updateMessages((prev) => [
      ...prev,
      {
        role: 'storm',
        text: reply,
        source: result.source,
        grounded: result.grounded,
        webSources: result.webSources || [],
      },
    ])

    const shouldSpeak = speakReply || voiceSessionRef.current || mode === 'avatar'
    if (!shouldSpeak) {
      updateState('idle')
      return
    }

    if (mode === 'avatar') {
      const avatarStarted = await speakWithAvatar(reply)
      if (avatarStarted) return
    }

    await speak(reply, {
      onStart: () => updateState('speaking'),
      onEnd: () => {
        updateState('idle')
        scheduleListen()
      },
      onError: () => {
        updateState('idle')
        scheduleListen(260)
      },
    })
  }

  function startListening({ auto = false } = {}) {
    if (!Recognition || stateRef.current === 'thinking') return
    clearRestartTimer()

    if (stateRef.current === 'speaking') {
      stopSpeaking()
      updateState('idle')
    }

    if (recognitionRef.current) {
      if (!auto) {
        try { recognitionRef.current.stop() } catch {}
      }
      return
    }

    if (!auto) setVoiceSessionActive(true)
    stopSpeaking()

    const recognition = new Recognition()
    recognition.continuous = false
    recognition.interimResults = true
    recognition.lang = language === 'niu' ? 'en-NZ' : 'en-US'
    let submitted = false

    recognition.onstart = () => {
      setListening(true)
      updateState('listening')
    }

    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((result) => result[0].transcript)
        .join('')
        .trim()
      setInput(transcript)
      const finalResult = event.results[event.results.length - 1]
      if (finalResult?.isFinal && transcript && !submitted) {
        submitted = true
        recognitionRef.current = null
        setListening(false)
        window.setTimeout(() => sendMessage(transcript, { speakReply: true }), 50)
      }
    }

    recognition.onerror = (event) => {
      recognitionRef.current = null
      setListening(false)
      updateState('idle')
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setVoiceSessionActive(false)
      } else {
        scheduleListen(450)
      }
    }

    recognition.onend = () => {
      recognitionRef.current = null
      setListening(false)
      if (stateRef.current === 'listening') updateState('idle')
      if (!submitted && voiceSessionRef.current) scheduleListen(220)
    }

    recognitionRef.current = recognition
    try {
      recognition.start()
    } catch {
      recognitionRef.current = null
      setListening(false)
      updateState('idle')
      scheduleListen(400)
    }
  }

  function endVoiceSession() {
    realtimeCall.current?.abort()
    realtimeCall.current = null
    clearRestartTimer()
    if (sessionTimerRef.current) window.clearTimeout(sessionTimerRef.current)
    sessionTimerRef.current = null
    voiceSessionRef.current = false
    setVoiceSession(false)
    stopSpeaking()
    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch {}
      recognitionRef.current = null
    }
    setListening(false)
    updateState('idle')
  }

  function handleTalk() {
    if (mode === 'chat') setMode('voice')
    if (voiceSessionRef.current) {
      endVoiceSession()
      return
    }

    stopSpeaking()

    // LiveKit remains an optional upgrade path. Until a dedicated TOP Lite
    // LiveKit agent is deployed and configured, use the reliable browser
    // speech-recognition -> STORM agent -> OpenAI TTS loop.
    if (realtimeEnabled && mode !== 'avatar') {
      const code = window.prompt('Enter your TOP Lite pilot code')
      if (!code) return
      setVoiceError('')
      const controller = new AbortController()
      realtimeCall.current = controller
      setVoiceSessionActive(true)
      updateState('thinking')
      const fail = message => {
        if (controller.signal.aborted) return
        endVoiceSession()
        setVoiceError(message)
      }
      startRealtimeVoice({code, signal:controller.signal, onState:updateState, onError:fail})
        .catch(error => fail(error.name === 'NotAllowedError' ? 'Microphone permission is required.' : 'Unable to connect. Check microphone access and the pilot code.'))
      return
    }
    if (liveKitVoiceEnabled) {
      setVoiceSessionActive(true)
      updateState('thinking')
      return
    }

    startListening()
  }

  function handleLiveKitDisconnected() {
    if (voiceSessionRef.current) setVoiceSessionActive(false)
    updateState('idle')
  }

  function handleLiveKitError() {
    if (voiceSessionRef.current) setVoiceSessionActive(false)
    updateState('idle')
  }

  function handleModeChange(nextMode) {
    setMode(nextMode)
    if (nextMode === 'chat' || realtimeCall.current) endVoiceSession()
  }

  function handleAvatarEnded() {
    updateState('idle')
    scheduleListen()
  }

  function newChat() {
    setPage('home')
    endVoiceSession()
    responseIdRef.current = null
    updateMessages([])
    setInput('')
    setMode('chat')
    setShowHistory(false)
  }

  return (
    <main className={`app-shell app-shell--${mode} ocean-current ${!messages.length && mode !== 'avatar' ? 'ocean-home' : ''}`}>
      <LiveKitVoiceSession
        active={voiceSession && liveKitVoiceEnabled && !realtimeCall.current}
        onState={updateState}
        onConnected={() => updateState('listening')}
        onDisconnected={handleLiveKitDisconnected}
        onError={handleLiveKitError}
      />
      <div className="future-grid" aria-hidden="true" />
      <div className="ambient ambient--one" />
      <div className="ambient ambient--two" />

      <aside className="rail" aria-label="TOP Lite navigation">
        <button className="rail__logo" type="button" aria-label="TOP Lite home" onClick={newChat}>
          <TopMark compact />
        </button>
        <div className="rail__actions">
          <button type="button" aria-label="New chat" onClick={newChat}><Plus size={19} /></button>
          <button type="button" aria-label="History" onClick={() => setShowHistory(true)}><History size={18} /></button>
        </div>
        <button className="rail__menu" type="button" aria-label="Menu"><Menu size={18} /></button>
      </aside>

      <section className="workspace">
        <header className="workspace__header">
          <div className="workspace__title">
            <span>TOP <em>Lite</em></span>
            <small>STORM · Pacific language intelligence</small>
          </div>
          <div className="workspace__tools">
            <ModeToggle mode={mode} onChange={handleModeChange} />
            <span className={`status-pill status-pill--${state}`}><i />{stateLabels[state]}</span>
            <LanguagePicker selected={language} onChange={setLanguage} />
          </div>
        </header>

        {page === 'lessons' ? (
          <section className="ocean-lesson">
            <h1>A first greeting</h1><p>Vagahau Niue</p><strong lang="niu">Fakaalofa lahi atu.</strong>
            <button type="button" onClick={() => { setPage('home'); handleTalk() }}><Mic size={19}/> Practise speaking</button>
          </section>
        ) : <>
        <div className={`chat-canvas ${messages.length ? 'chat-canvas--active' : ''}`}>
          {!messages.length && mode !== 'avatar' && <h1 className="ocean-title">Vagahau Niue</h1>}
          <section className={`storm-stage storm-stage--${mode} ${messages.length ? 'storm-stage--compact' : ''}`} aria-label="STORM presence">
            <div className="storm-stage__halo" aria-hidden="true" />
            <div className="storm-presence">
              {mode === 'avatar' ? (
                <AvatarFace videoUrl={avatarVideoUrl} state={state} ready={avatarReady} onEnded={handleAvatarEnded} />
              ) : (
                !messages.length ? <div className={'ocean-orb ocean-orb--' + state} aria-hidden="true" /> : <StormOrb state={state} mode={mode} />
              )}
            </div>
            <div className="storm-stage__meta">
              <span>{mode === 'avatar' ? (avatarReady ? 'Avatar mode · connected' : 'Avatar mode · voice fallback') : mode === 'voice' ? 'Voice mode' : 'Conversational mode'}</span>
              <strong>STORM</strong>
            </div>
          </section>

          {messages.length === 0 ? (
            <div className="ocean-voice">
              <button type="button" onClick={handleTalk} disabled={!voiceSession && (thinking || !(realtimeEnabled || liveKitVoiceEnabled || Recognition))} aria-label={voiceSession ? 'End voice session' : 'Tap to speak'}>{voiceSession ? <Square/> : <Mic/>}</button>
              <span aria-live="polite">{voiceSession ? stateLabels[state] : 'Tap to speak'}</span>
            </div>
          ) : (
            <div className="thread" aria-live="polite">
              {messages.map((message, index) => (
                <article key={`${message.role}-${index}`} className={`thread-row thread-row--${message.role}`}>
                  {message.role === 'storm' && (
                    <div className="thread-avatar" aria-hidden="true">
                      <span className={`thread-avatar__orb thread-avatar__orb--${state}`} />
                    </div>
                  )}
                  <div className="thread-message">
                    {message.role === 'storm' && <strong>STORM</strong>}
                    <p>{message.text}</p>
                    {message.role === 'storm' && message.webSources?.length > 0 && (
                      <div className="thread-sources">
                        {message.webSources.slice(0, 3).map((source) => (
                          <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              ))}
              {thinking && (
                <article className="thread-row thread-row--storm">
                  <div className="thread-avatar"><span className="thread-avatar__orb thread-avatar__orb--thinking" /></div>
                  <div className="thinking-dots" aria-label="STORM is thinking"><span /><span /><span /></div>
                </article>
              )}
            </div>
          )}
        </div>

        <footer className="composer-dock">
          {voiceError && <p role="alert">{voiceError}</p>}
          {voiceSession && (
            <div className="voice-banner">
              <span className="voice-banner__pulse" />
              Live voice · 5 minute window
              <button type="button" onClick={endVoiceSession}>End</button>
            </div>
          )}
          <Composer
            value={input}
            onChange={setInput}
            onSubmit={() => sendMessage(input, { speakReply: false })}
            listening={listening}
            onMic={() => startListening()}
            canListen={Boolean(Recognition)}
            onTalk={handleTalk}
            busy={thinking}
            voiceSession={voiceSession}
            speaking={state === 'speaking'}
          />
          <p className="composer-note">STORM can make mistakes. Language content should be community validated.</p>
        </footer></>}
        <nav className="ocean-nav" aria-label="Practice navigation">
          {[[ 'home', Home, 'Home' ], [ 'lessons', Layers, 'Lessons' ]].map(([id, Icon, label]) => <button key={id} type="button" aria-current={page === id ? 'page' : undefined} onClick={() => { if (page !== id) endVoiceSession(); setPage(id) }}><Icon size={19}/>{label}</button>)}
        </nav>
      </section>

      {showHistory && (
        <aside className="history-panel" aria-label="Conversation history">
          <div className="history-panel__head">
            <div><strong>History</strong><small>Current session</small></div>
            <button type="button" onClick={() => setShowHistory(false)} aria-label="Close history"><X size={18} /></button>
          </div>
          {messages.length === 0 ? (
            <p className="history-empty">No conversation yet.</p>
          ) : (
            messages.map((message, index) => (
              <div key={`history-${index}`} className="history-item">
                <small>{message.role === 'storm' ? 'STORM' : 'You'}</small>
                <p>{message.text}</p>
              </div>
            ))
          )}
        </aside>
      )}
    </main>
  )
}
