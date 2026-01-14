import { useState, useRef, useEffect } from 'react'

// Hardcoded API key - Replace with your actual API key
const GEMINI_API_KEY = '9210966463731a3831d8eee6c01d1a4f2e9c68fefacd61a5d935d35f7db4d238'

function App() {
  const [count, setCount] = useState(0)
  const [permissionStatus, setPermissionStatus] = useState('')
  const [isRecording, setIsRecording] = useState(false)
  // Buffer for accumulating words before committing
  const [transcriptBuffer, setTranscriptBuffer] = useState([])
  const [currentBufferLine, setCurrentBufferLine] = useState('')
  const streamsRef = useRef({ screen: null, mic: null })
  const audioContextRef = useRef(null)
  const processorRef = useRef(null)
  const websocketRef = useRef(null)
  const setupAcknowledgedRef = useRef(false)
  const isRecordingRef = useRef(false) // Use ref to avoid closure issues
  // Timer for silence detection
  const silenceTimerRef = useRef(null)
  const SILENCE_THRESHOLD_MS = 1500 // 1.5 seconds of silence = new line
  const receivingTranscriptsRef = useRef(false)
  // Ref to track the current buffer line for timer access
  const currentBufferLineRef = useRef('')

  // Update ref whenever state changes
  useEffect(() => {
    currentBufferLineRef.current = currentBufferLine
  }, [currentBufferLine])

  // Commit the current buffer as a completed line
  const commitBufferLine = () => {
    const currentLine = currentBufferLineRef.current
    if (currentLine.trim()) {
      const line = currentLine.trim()
      console.log('📝 Committing line:', line)
      setTranscriptBuffer(prev => [...prev, line])
      setCurrentBufferLine('')
    }
  }

  // Add a word to the current buffer and restart silence timer
  const addWordToBuffer = (word) => {
    const trimmedWord = word.trim()
    if (!trimmedWord) return

    setCurrentBufferLine(prev => {
      const newLine = prev ? `${prev} ${trimmedWord}` : trimmedWord
      console.log(`➕ Buffer: "${newLine}"`)
      return newLine
    })

    resetSilenceTimer()
    receivingTranscriptsRef.current = true
  }

  // Reset or start the silence detection timer
  const resetSilenceTimer = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current)
    }

    console.log(`⏱️ Timer reset: ${SILENCE_THRESHOLD_MS}ms`)
    silenceTimerRef.current = setTimeout(() => {
      console.log('🤫 Silence detected - committing line')
      receivingTranscriptsRef.current = false
      commitBufferLine()
    }, SILENCE_THRESHOLD_MS)
  }

  // Clear all timers during cleanup
  const clearSilenceTimer = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current)
      silenceTimerRef.current = null
    }
  }

  // Connect to Gemini Live API using WebSocket
  const connectToGemini = async (apiKey) => {
    const MODEL = 'gemini-2.0-flash-exp'
    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${apiKey}`

    return new Promise((resolve, reject) => {
      const websocket = new WebSocket(wsUrl)
      websocketRef.current = websocket

      websocket.onopen = () => {
        console.log('✅ Connected to Gemini Live API')

        setupAcknowledgedRef.current = false

        // Send setup message
        const setupMessage = {
          setup: {
            model: `models/${MODEL}`,
            generation_config: {
              response_modalities: ["TEXT"]
            },
            input_audio_transcription: {
            }
          }
        }

        websocket.send(JSON.stringify(setupMessage))
        console.log('📤 Setup message sent. Waiting for acknowledgment...')
        console.log('📋 Setup message content:', JSON.stringify(setupMessage, null, 2))
      }

      websocket.onmessage = async (event) => {
        try {
          // Handle both Blob and string messages
          let data
          if (event.data instanceof Blob) {
            data = await event.data.text()
          } else if (typeof event.data === 'string') {
            data = event.data
          } else {
            console.error('Unknown message type:', typeof event.data)
            return
          }

          const response = JSON.parse(data)

          // Log full response for debugging (only first few times to avoid spam)
          if (!window.responseLogCount) window.responseLogCount = 0
          if (window.responseLogCount < 5) {
            console.log('📦 Full Gemini Response:', JSON.stringify(response, null, 2))
            window.responseLogCount++
          }

          // Check for setup acknowledgment
          if (response.setupComplete !== undefined) {
            console.log('✅ Setup complete detected!')
            if (!setupAcknowledgedRef.current) {
              setupAcknowledgedRef.current = true
              console.log('🎤 Starting audio streaming...')
              startAudioStreaming()
              resolve()
            }
          }

          // Check multiple possible paths for transcription
          let transcriptText = null

          // Path 1: serverContent.inputTranscription.text
          if (response.serverContent?.inputTranscription?.text) {
            transcriptText = response.serverContent.inputTranscription.text
            console.log('📝 Found transcript in serverContent.inputTranscription.text')
          }
          // Path 2: serverContent.inputTranscription (direct)
          else if (response.serverContent?.inputTranscription && typeof response.serverContent.inputTranscription === 'string') {
            transcriptText = response.serverContent.inputTranscription
            console.log('📝 Found transcript in serverContent.inputTranscription (string)')
          }
          // Path 3: inputTranscription.text (root level)
          else if (response.inputTranscription?.text) {
            transcriptText = response.inputTranscription.text
            console.log('📝 Found transcript in inputTranscription.text (root)')
          }
          // Path 4: inputTranscription (root level, direct)
          else if (response.inputTranscription && typeof response.inputTranscription === 'string') {
            transcriptText = response.inputTranscription
            console.log('📝 Found transcript in inputTranscription (root, string)')
          }
          // Path 5: serverContent.candidates (alternative structure)
          else if (response.serverContent?.candidates?.[0]?.content?.parts?.[0]?.text) {
            transcriptText = response.serverContent.candidates[0].content.parts[0].text
            console.log('📝 Found transcript in serverContent.candidates')
          }
          // Path 6: Check for any text field in serverContent
          else if (response.serverContent?.text) {
            transcriptText = response.serverContent.text
            console.log('📝 Found transcript in serverContent.text')
          }

          // If we found a transcript, display it
          if (transcriptText && transcriptText.trim()) {
            const trimmedText = transcriptText.trim()
            console.log('%c🎤 TRANSCRIPT RECEIVED: ' + trimmedText, 'color: #4CAF50; font-weight: bold; font-size: 16px; background: #1a1a1a; padding: 5px;')
            // Add to buffer instead of immediately committing
            addWordToBuffer(trimmedText)
          } else {
            // Log when we receive a response but no transcript (for debugging)
            if (response.serverContent || response.inputTranscription) {
              console.log('⚠️ Response received but no transcript found. Response keys:', Object.keys(response))
              if (response.serverContent) {
                console.log('   serverContent keys:', Object.keys(response.serverContent))
              }
            }
          }

          // Handle model's response (if any)
          if (response.serverContent?.modelTurn?.parts?.[0]?.text) {
            const modelResponse = response.serverContent.modelTurn.parts[0].text
            console.log('🤖 Gemini Response:', modelResponse)
          }
        } catch (error) {
          console.error('❌ Error parsing WebSocket message:', error)
        }
      }

      websocket.onerror = (error) => {
        console.error('❌ WebSocket error:', error)
        reject(error)
      }

      websocket.onclose = (event) => {
        console.log('🔌 WebSocket closed:', event.code, event.reason)
        // Commit buffer on unexpected close
        if (isRecording && event.code !== 1000) {
          commitBufferLine()
          clearSilenceTimer()
          stopRecording()
        }
      }
    })
  }

  // Start streaming audio to WebSocket
  const startAudioStreaming = async () => {
    const micStream = streamsRef.current.mic
    const screenStream = streamsRef.current.screen
    const audioContext = audioContextRef.current

    if (!micStream || !screenStream || !audioContext) {
      console.error('❌ Audio streams not ready')
      return
    }

    try {
      // Load AudioWorklet module from public folder
      await audioContext.audioWorklet.addModule('/audio-processor.worklet.js')
      console.log('✅ AudioWorklet module loaded')

      // Create sources for both mic and tab audio
      const micSource = audioContext.createMediaStreamSource(micStream)
      const screenAudioTracks = screenStream.getAudioTracks()
      const screenSource = audioContext.createMediaStreamSource(
        new MediaStream(screenAudioTracks)
      )

      // Create a destination to mix both audio streams
      const geminiDestination = audioContext.createMediaStreamDestination()

      // Connect both sources to the destination
      micSource.connect(geminiDestination)
      screenSource.connect(geminiDestination)

      // Create AudioWorkletNode instead of ScriptProcessor
      const processor = new AudioWorkletNode(audioContext, 'audio-stream-processor')
      processorRef.current = processor

      // Handle messages from the worklet processor
      let audioChunkCount = 0
      processor.port.onmessage = (event) => {
        if (event.data.type === 'audioData') {
          audioChunkCount++
          
          // Check conditions - use ref to get current value
          if (!isRecordingRef.current) {
            if (audioChunkCount <= 3) console.warn('⚠️ Audio chunk blocked: isRecording is false')
            return
          }
          if (!setupAcknowledgedRef.current) {
            if (audioChunkCount <= 3) console.warn('⚠️ Audio chunk blocked: setupAcknowledged is false')
            return
          }
          if (!websocketRef.current) {
            if (audioChunkCount <= 3) console.warn('⚠️ Audio chunk blocked: websocket is null')
            return
          }
          if (websocketRef.current.readyState !== WebSocket.OPEN) {
            if (audioChunkCount <= 3) console.warn(`⚠️ Audio chunk blocked: WebSocket state is ${websocketRef.current.readyState} (not OPEN)`)
            return
          }

          // Send to Gemini
          try {
            // Convert ArrayBuffer to base64 in main thread (btoa is available here)
            const pcm16Array = new Int16Array(event.data.data)
            const base64Audio = btoa(String.fromCharCode(...new Uint8Array(pcm16Array.buffer)))
            
            const audioMessage = {
              realtime_input: {
                media_chunks: [{
                  data: base64Audio,
                  mime_type: "audio/pcm;rate=16000"
                }]
              }
            }

            if (websocketRef.current.readyState === WebSocket.OPEN) {
              websocketRef.current.send(JSON.stringify(audioMessage))
            } else {
              console.warn(`⚠️ WebSocket not OPEN when trying to send chunk #${audioChunkCount}`)
            }
          } catch (error) {
            console.error('❌ Error sending audio:', error)
          }
        }
      }

      // Connect the mixed destination to the processor
      const mixedSource = audioContext.createMediaStreamSource(geminiDestination.stream)
      mixedSource.connect(processor)
      processor.connect(audioContext.destination)

      console.log('✅ Audio streaming started with MIC + TAB audio (using AudioWorklet)')
    } catch (error) {
      console.error('❌ Error setting up AudioWorklet:', error)
      // Fallback to ScriptProcessor if AudioWorklet fails
      console.warn('⚠️ Falling back to ScriptProcessor (deprecated)')
      const bufferSize = 4096
      const fallbackProcessor = audioContext.createScriptProcessor(bufferSize, 1, 1)
      processorRef.current = fallbackProcessor

      fallbackProcessor.onaudioprocess = (e) => {
        if (!isRecording || !setupAcknowledgedRef.current || !websocketRef.current || websocketRef.current.readyState !== WebSocket.OPEN) {
          return
        }

        const inputData = e.inputBuffer.getChannelData(0)
        const pcm16 = new Int16Array(inputData.length)
        for (let i = 0; i < inputData.length; i++) {
          pcm16[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7FFF
        }

        const base64Audio = btoa(String.fromCharCode(...new Uint8Array(pcm16.buffer)))

        try {
          const audioMessage = {
            realtime_input: {
              media_chunks: [{
                data: base64Audio,
                mime_type: "audio/pcm;rate=16000"
              }]
            }
          }

          if (websocketRef.current.readyState === WebSocket.OPEN) {
            websocketRef.current.send(JSON.stringify(audioMessage))
          }
        } catch (error) {
          console.error('❌ Error sending audio:', error)
        }
      }

      const mixedSource = audioContext.createMediaStreamSource(geminiDestination.stream)
      mixedSource.connect(fallbackProcessor)
      fallbackProcessor.connect(audioContext.destination)
    }
  }

  const requestScreenShare = async () => {
    try {
      // Step 1: Request microphone permission first
      setPermissionStatus('🎤 Requesting microphone permission...')
      console.log('🎤 Requesting microphone permission...')
      
      const micStream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      })
      
      console.log('✅ Microphone permission granted!')
      streamsRef.current.mic = micStream

      // Step 2: Request screen share with audio
      setPermissionStatus('🖥️ Requesting screen share... IMPORTANT: Share a browser TAB and check "Share tab audio"')
      console.log('🖥️ Requesting screen share permission...')
      
      const screenStream = await navigator.mediaDevices.getDisplayMedia({ 
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      })
      
      console.log('✅ Screen share permission granted!')
      streamsRef.current.screen = screenStream

      // Get tracks
      const micTracks = micStream.getAudioTracks()
      const screenAudioTracks = screenStream.getAudioTracks()
      
      console.log(`🎤 Microphone tracks: ${micTracks.length}`)
      console.log(`🔊 Screen audio tracks: ${screenAudioTracks.length}`)

      // Important check
      if (screenAudioTracks.length === 0) {
        setPermissionStatus('⚠️ WARNING: No system audio detected! Make sure you shared a BROWSER TAB (not window/entire screen) and checked "Share tab audio"')
        console.warn('⚠️ No screen audio tracks found! User may not have selected "Share tab audio"')
      }

      // Stop video track (we only need audio)
      screenStream.getVideoTracks().forEach(track => track.stop())

      setPermissionStatus(`🔴 Connecting to Gemini... Mic: ${micTracks.length > 0 ? '✓' : '✗'} | Tab Audio: ${screenAudioTracks.length > 0 ? '✓' : '✗'}`)
      setIsRecording(true)

      // Create AudioContext with 16kHz sample rate for Gemini
      const audioContext = new AudioContext({ sampleRate: 16000 })
      audioContextRef.current = audioContext
      console.log('✅ AudioContext created with 16kHz sample rate')

      // Connect to Gemini Live API
      console.log('🔗 Connecting to Gemini Live API...')
      await connectToGemini(GEMINI_API_KEY)

      setPermissionStatus(`🔴 Streaming to Gemini... Mic: ${micTracks.length > 0 ? '✓' : '✗'} | Tab Audio: ${screenAudioTracks.length > 0 ? '✓' : '✗'}`)
      isRecordingRef.current = true // Update ref
      console.log('✅ Recording and streaming started!')

      // Auto-stop when screen share ends
      screenStream.getTracks().forEach(track => {
        track.addEventListener('ended', () => {
          console.log('🛑 Screen share ended, stopping recording...')
          stopRecording()
        })
      })

    } catch (error) {
      console.error('❌ Error:', error)
      
      // Cleanup on error
      if (streamsRef.current.screen) {
        streamsRef.current.screen.getTracks().forEach(track => track.stop())
      }
      if (streamsRef.current.mic) {
        streamsRef.current.mic.getTracks().forEach(track => track.stop())
      }

      let errorMsg = 'Error occurred'
      if (error.name === 'NotAllowedError') {
        errorMsg = '❌ Permission denied - Please allow microphone and screen share'
      } else if (error.name === 'NotFoundError') {
        errorMsg = '❌ No microphone found'
      } else {
        errorMsg = `❌ Error: ${error.message}`
      }
      
      setPermissionStatus(errorMsg)
      setIsRecording(false)
      isRecordingRef.current = false // Update ref
    }
  }

  const stopRecording = () => {
    console.log('🛑 Stopping recording...')
    // CRITICAL: Commit any remaining buffer before cleanup
    commitBufferLine()
    clearSilenceTimer()
    setIsRecording(false)
    isRecordingRef.current = false // Update ref
    setupAcknowledgedRef.current = false

    // Disconnect processor
    if (processorRef.current) {
      // If it's an AudioWorkletNode, send stop message first
      if (processorRef.current instanceof AudioWorkletNode) {
        processorRef.current.port.postMessage('stop')
      }
      processorRef.current.disconnect()
      processorRef.current = null
    }

    // Close WebSocket
    if (websocketRef.current) {
      websocketRef.current.close()
      websocketRef.current = null
    }

    // Close audio context
    if (audioContextRef.current) {
      audioContextRef.current.close()
      audioContextRef.current = null
    }

    // Stop all tracks
    if (streamsRef.current.mic) {
      streamsRef.current.mic.getTracks().forEach(track => track.stop())
      streamsRef.current.mic = null
    }

    if (streamsRef.current.screen) {
      streamsRef.current.screen.getTracks().forEach(track => track.stop())
      streamsRef.current.screen = null
    }

    setPermissionStatus('✅ Recording stopped')
    // Don't clear transcriptions - keep them visible
    console.log('✅ Recording stopped and cleaned up')
  }

  // Cleanup effect for component unmount
  useEffect(() => {
    return () => {
      clearSilenceTimer()
    }
  }, [])

  return (
    <div style={{ 
      minHeight: '100vh', 
      display: 'flex', 
      flexDirection: 'column', 
      alignItems: 'center', 
      justifyContent: 'center',
      background: '#242424',
      color: 'white',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      padding: '20px'
    }}>
      <h1>🎙️ Mic + System Audio to Gemini</h1>
      
      <div style={{
        background: '#1a1a1a',
        padding: '30px',
        borderRadius: '12px',
        maxWidth: '600px',
        width: '100%',
        marginTop: '20px'
      }}>
        <div style={{
          background: '#2a2a2a',
          padding: '20px',
          borderRadius: '8px',
          marginBottom: '20px',
          fontSize: '14px',
          lineHeight: '1.6'
        }}>
          <h3 style={{ marginTop: 0 }}>⚠️ Important Instructions:</h3>
          <ol style={{ paddingLeft: '20px' }}>
            <li>Click "Start Recording"</li>
            <li>Allow microphone access</li>
            <li><strong>Share a BROWSER TAB (not window or entire screen)</strong></li>
            <li><strong>Check the "Share tab audio" checkbox ✓</strong></li>
            <li>Transcriptions will appear below in real-time</li>
          </ol>
        </div>

        {!isRecording ? (
          <button 
            onClick={requestScreenShare}
            style={{
              width: '100%',
              padding: '15px 30px',
              fontSize: '18px',
              fontWeight: 'bold',
              background: '#646cff',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              transition: 'background 0.2s'
            }}
            onMouseOver={(e) => e.target.style.background = '#535bf2'}
            onMouseOut={(e) => e.target.style.background = '#646cff'}
          >
            🎙️ Start Recording
          </button>
        ) : (
          <button 
            onClick={stopRecording}
            style={{
              width: '100%',
              padding: '15px 30px',
              fontSize: '18px',
              fontWeight: 'bold',
              background: '#f44336',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              transition: 'background 0.2s'
            }}
            onMouseOver={(e) => e.target.style.background = '#d32f2f'}
            onMouseOut={(e) => e.target.style.background = '#f44336'}
          >
            ⏹️ Stop Recording
          </button>
        )}

        {permissionStatus && (
          <div style={{
            marginTop: '20px',
            padding: '15px',
            background: permissionStatus.includes('✓') ? '#1b5e20' : 
                       permissionStatus.includes('⚠️') ? '#f57c00' :
                       permissionStatus.includes('❌') ? '#c62828' : '#2a2a2a',
            borderRadius: '8px',
            fontSize: '14px',
            lineHeight: '1.5'
          }}>
            {permissionStatus}
          </div>
        )}

        {/* Transcription Display */}
        {(transcriptBuffer.length > 0 || currentBufferLine) && (
          <div style={{
            marginTop: '20px',
            background: '#2a2a2a',
            borderRadius: '8px',
            padding: '20px',
            maxHeight: '400px',
            overflowY: 'auto'
          }}>
            <h3 style={{ marginTop: 0, marginBottom: '15px', color: '#4CAF50' }}>
              🎤 Live Transcriptions ({transcriptBuffer.length})
            </h3>
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}>
              {transcriptBuffer.map((line, index) => (
                <div
                  key={`line-${index}`}
                  style={{
                    background: '#1a1a1a',
                    padding: '12px',
                    borderRadius: '6px',
                    borderLeft: '3px solid #4CAF50',
                    fontSize: '14px',
                    lineHeight: '1.5'
                  }}
                >
                  {line}
                </div>
              ))}
              {/* Show current in-progress buffer */}
              {currentBufferLine && (
                <div
                  key="current-buffer"
                  style={{
                    background: '#1a1a1a',
                    padding: '12px',
                    borderRadius: '6px',
                    borderLeft: '3px solid #FFA726',
                    fontSize: '14px',
                    lineHeight: '1.5',
                    opacity: 0.7
                  }}
                >
                  {currentBufferLine}
                  <span style={{
                    marginLeft: '8px',
                    animation: 'pulse 1s infinite'
                  }}>
                    ▌
                  </span>
                </div>
              )}
            </div>
            {(transcriptBuffer.length > 0 || currentBufferLine) && (
              <button
                onClick={() => {
                  setTranscriptBuffer([])
                  setCurrentBufferLine('')
                  clearSilenceTimer()
                }}
                style={{
                  marginTop: '15px',
                  padding: '8px 16px',
                  background: '#f44336',
                  color: 'white',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontSize: '12px'
                }}
              >
                Clear All
              </button>
            )}
          </div>
        )}
      </div>

      
    </div>
  )
}

export default App