class AudioStreamProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    // Smaller buffer for more frequent sends (128 samples = ~8ms at 16kHz)
    this.bufferSize = 128
    this.buffer = new Float32Array(this.bufferSize)
    this.bufferIndex = 0
    this.chunkCount = 0
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0]
    
    if (input.length > 0 && input[0].length > 0) {
      const inputChannel = input[0]
      
      for (let i = 0; i < inputChannel.length; i++) {
        this.buffer[this.bufferIndex++] = inputChannel[i]
        
        if (this.bufferIndex >= this.bufferSize) {
          this.chunkCount++
          
          // Convert float32 to int16 PCM
          const pcm16 = new Int16Array(this.bufferSize)
          for (let j = 0; j < this.bufferSize; j++) {
            pcm16[j] = Math.max(-1, Math.min(1, this.buffer[j])) * 0x7FFF
          }
          
          // Send raw PCM16 data to main thread (NOT base64 encoded)
          // Main thread will handle the base64 encoding
          this.port.postMessage({
            type: 'audioData',
            data: pcm16.buffer
          }, [pcm16.buffer]) // Transfer the buffer for better performance
          
          this.bufferIndex = 0
          this.buffer = new Float32Array(this.bufferSize)
        }
      }
    }
    
    return true
  }
}

registerProcessor('audio-stream-processor', AudioStreamProcessor)