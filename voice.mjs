let modelPromise;
const commandGrammar = JSON.stringify([
  '造 一间 小屋', '造 一 间 小屋', '建 一间 小屋', '建 一个 房子', '帮 我 建 一个 房子',
  '建 一座 木屋', '搭 一间 木屋', '给 刚才 那 间 加 一 层',
  '再 加 一层', '加 一 层', '撤销', '撤销 刚才 的 操作', '撤销 上 一步',
  '把 门 刷 成 蓝色', '把 门 刷 成 红色', '把 门 刷 成 绿色', '把 门 刷 成 黄色',
  '把 门 刷 成 棕色', '[unk]',
]);

function loadModel() {
  if (!modelPromise) {
    modelPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/speech-runtime/vosk.js';
      script.onload = () => resolve(globalThis.Vosk);
      script.onerror = () => reject(new Error('本机语音组件未准备好，可使用文字。'));
      document.head.append(script);
    }).then(vosk => vosk.createModel('/speech-runtime/vosk-cn.tar.gz', -1))
      .catch(error => {
        modelPromise = undefined;
        throw error;
      });
  }
  return modelPromise;
}

export async function startVoiceCapture(onPartial) {
  if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioWorkletNode)
    throw new Error('当前浏览器无法使用麦克风，可使用文字。');
  const audio = new AudioContext({ sampleRate: 16000 });
  let stream;
  let recognizer;
  let frames;
  let source;
  function cleanup() {
    frames?.disconnect();
    source?.disconnect();
    stream?.getTracks().forEach(track => track.stop());
    if (audio.state !== 'closed') void audio.close();
  }
  try {
    await audio.resume();
    const model = await loadModel();
    await audio.audioWorklet.addModule('/voice-worklet.mjs');
    recognizer = new model.KaldiRecognizer(audio.sampleRate, commandGrammar);
    frames = new AudioWorkletNode(audio, 'elsewhere-microphone');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    source = audio.createMediaStreamSource(stream);
    const sentences = [];
    let finishResult;
    recognizer.on('result', message => {
      if (message.result?.text) sentences.push(message.result.text);
      finishResult?.();
    });
    recognizer.on('partialresult', message => onPartial(message.result?.partial ?? ''));
    frames.port.onmessage = event => recognizer.acceptWaveformFloat(event.data, audio.sampleRate);
    source.connect(frames);
    frames.connect(audio.destination);
    let stopped = false;
    return {
      async stop() {
        if (stopped) return '';
        stopped = true;
        frames.port.onmessage = null;
        cleanup();
        try {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('没有收到语音识别结果，请重试或使用文字。')), 2200);
            finishResult = () => { clearTimeout(timer); resolve(); };
            recognizer.retrieveFinalResult();
          });
          return sentences.join(' ').trim();
        } finally {
          recognizer.remove();
        }
      },
    };
  } catch (error) {
    recognizer?.remove();
    cleanup();
    throw error;
  }
}
