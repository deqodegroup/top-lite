export function startRealtimeVoice({code, signal, onState, onError}) {
  const peer = new RTCPeerConnection()
  const speaker = new Audio()
  const channel = peer.createDataChannel('oai-events')
  let stream
  function close() {
    stream?.getTracks().forEach(track => track.stop())
    peer.close()
    speaker.pause()
    speaker.srcObject = null
  }
  signal.addEventListener('abort', close, {once:true})
  peer.ontrack = event => {
    speaker.srcObject = event.streams[0]
    speaker.play().catch(() => { if (!signal.aborted) onError('Audio playback was blocked.') })
  }
  channel.onmessage = ({data}) => {
    const event = JSON.parse(data)
    if (event.type === 'output_audio_buffer.started') onState('speaking')
    if (['input_audio_buffer.speech_started','output_audio_buffer.stopped','output_audio_buffer.cleared'].includes(event.type)) onState('listening')
    if (event.type === 'error') onError('Voice session interrupted.')
  }
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'connected') onState('listening')
    if (!signal.aborted && ['failed','disconnected'].includes(peer.connectionState)) onError('Voice connection lost.')
  }
  return (async () => {
    stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true}})
    if (signal.aborted) { close(); return }
    for (const track of stream.getTracks()) peer.addTrack(track,stream)
    const offer = await peer.createOffer()
    await peer.setLocalDescription(offer)
    const response = await fetch('/api/realtime',{method:'POST',headers:{'Content-Type':'text/plain',Authorization:'Bearer ' + code},body:offer.sdp,signal})
    if (!response.ok) throw new Error(response.status === 403 ? 'Check your pilot code.' : 'Unable to start the voice pilot.')
    await peer.setRemoteDescription({type:'answer',sdp:await response.text()})
  })()
}
