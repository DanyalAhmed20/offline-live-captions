/** Opens the microphone and calls `onAudio` with 16 kHz, 16-bit mono chunks. */
export async function openMicrophone(onAudio) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true },
  });
  const context = new AudioContext();
  await context.audioWorklet.addModule('microphone-worklet.js');
  const tap = new AudioWorkletNode(context, 'microphone-tap', { numberOfOutputs: 0 });
  tap.port.onmessage = ({ data }) => onAudio(data);
  context.createMediaStreamSource(stream).connect(tap);
  await context.resume();
  return {
    close() {
      for (const track of stream.getTracks()) track.stop();
      context.close();
    },
  };
}
