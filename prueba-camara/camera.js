'use strict';

const $ = id => document.getElementById(id);
const video = $('video');
const guide = $('guide');
const start = $('start');
const direction = $('direction');
const result = $('result');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d', { willReadFrequently: true });
const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sourceAmount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const enginePath = 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist';
let engineLoading;
let current;
let rate = null;
let rateLoading = false;
let source = 'COP';
let accepted = null;

function status(message) {
  if ($('status').textContent !== message) $('status').textContent = message;
}

function loadEngine() {
  if (!engineLoading) {
    engineLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = enginePath + '/tesseract.min.js';
      script.integrity = 'sha384-r1ru3tcf6FhnCFR4B7pIFG+BhFF9LlFtz/P1y4pblWn3AGs9y3lBx5SKLNf4+rED';
      script.crossOrigin = 'anonymous';
      script.onload = () => resolve(window.Tesseract);
      script.onerror = reject;
      document.head.append(script);
    }).catch(error => {
      engineLoading = null;
      throw error;
    });
  }
  return engineLoading;
}

async function loadRate() {
  if (rateLoading) return;
  rateLoading = true;
  try {
    const response = await fetch('https://api.frankfurter.dev/v2/rate/USD/COP', { cache: 'no-store' });
    if (!response.ok) throw new Error('Tasa no disponible');
    const { rate: value } = await response.json();
    if (!Number.isFinite(value) || value <= 0) throw new Error('Tasa inválida');
    rate = value;
    $('rate').textContent = '1 USD = ' + money.format(rate) + ' COP';
  } catch {
    $('rate').textContent = 'Tasa no disponible · toca Activar cámara para reintentar';
  } finally {
    rateLoading = false;
  }
  renderResult();
}

function parsePrice(value) {
  let normalized = value;
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(value)) normalized = value.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(value)) normalized = value.replace(/\./g, '').replace(',', '.');
  else if (/^\d+([.,]\d{1,2})?$/.test(value)) normalized = value.replace(',', '.');
  else return null;
  const number = Number(normalized);
  return number > 0 && number <= 999999999 ? number : null;
}

function scanPrice(text) {
  const matches = text.match(/\d[\d.,]*/g) || [];
  const prices = new Set(matches.map(token => parsePrice(token.replace(/[.,]+$/, ''))).filter(price => price !== null));
  return { value: prices.size === 1 ? prices.values().next().value : null, multiple: prices.size > 1 };
}

function captureGuide() {
  const visible = video.getBoundingClientRect();
  const box = guide.getBoundingClientRect();
  const scale = Math.max(visible.width / video.videoWidth, visible.height / video.videoHeight);
  const left = (box.left - visible.left + (video.videoWidth * scale - visible.width) / 2) / scale;
  const top = (box.top - visible.top + (video.videoHeight * scale - visible.height) / 2) / scale;
  const width = box.width / scale;
  const height = box.height / scale;
  canvas.width = 780;
  canvas.height = Math.round(canvas.width * height / width);
  context.drawImage(video, left, top, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function renderResult() {
  result.hidden = accepted === null;
  if (accepted === null) return;
  $('detected').textContent = sourceAmount.format(accepted) + ' ' + source;
  $('converted').textContent = rate === null ? 'Tasa no disponible' : '≈ ' +
    (source === 'COP' ? money.format(accepted / rate) + ' USD' : money.format(accepted * rate) + ' COP');
}

function stopSession(message = 'Cámara apagada. Puedes activarla de nuevo.') {
  const session = current;
  current = null;
  session?.stream?.getTracks().forEach(track => track.stop());
  session?.worker?.terminate().catch(() => {});
  video.srcObject = null;
  start.textContent = 'Activar cámara';
  accepted = null;
  renderResult();
  status(message);
}

async function scan(session) {
  let last = null;
  let repeats = 0;
  let misses = 0;
  while (current === session) {
    if (video.readyState >= 2 && video.videoWidth) {
      const { data } = await session.worker.recognize(captureGuide());
      if (current !== session) return;
      const { value, multiple } = scanPrice(data.text);
      const price = data.confidence >= 55 ? value : null;
      repeats = price === last ? repeats + 1 : 1;
      last = price;
      if (price !== null && repeats >= 2) {
        misses = 0;
        if (accepted !== price) {
          accepted = price;
          renderResult();
          status('Precio detectado. Apunta a otro para convertirlo.');
        }
      } else if (price !== accepted || price === null) {
        if (++misses >= 2) {
          accepted = null;
          renderResult();
        }
        if (accepted === null) status(multiple ? 'Acércate hasta que se vea un solo precio.' : 'Mantén el precio dentro del recuadro.');
      }
    }
    await new Promise(resolve => setTimeout(resolve, 650));
  }
}

async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia || !context) {
    status('La cámara no está disponible en este navegador.');
    return;
  }
  const session = {};
  current = session;
  start.textContent = 'Apagar cámara';
  status('Abriendo cámara…');
  if (rate === null) loadRate();

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    if (current !== session) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    session.stream = stream;
    for (const track of stream.getVideoTracks()) {
      track.addEventListener('ended', () => {
        if (current === session) stopSession('Se interrumpió la cámara. Vuelve a activarla.');
      });
    }
    video.srcObject = stream;
    await video.play();
    if (current !== session) return;
    status('Preparando el lector de precios…');
    const engine = await loadEngine();
    if (current !== session) return;
    const worker = await engine.createWorker('eng', engine.OEM.LSTM_ONLY, {
      workerPath: enginePath + '/worker.min.js',
      corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.1.2',
      langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int'
    });
    if (current !== session) {
      await worker.terminate();
      return;
    }
    session.worker = worker;
    await worker.setParameters({
      tessedit_pageseg_mode: engine.PSM.SPARSE_TEXT,
      tessedit_char_whitelist: '0123456789,.$ '
    });
    if (current !== session) return;
    status('Mantén el precio dentro del recuadro.');
    await scan(session);
  } catch (error) {
    if (current !== session) return;
    stopSession(error?.name === 'NotAllowedError'
      ? 'Permite el acceso a la cámara en Safari y vuelve a intentar.'
      : (session.stream ? 'El lector no pudo iniciarse. Intenta de nuevo con conexión.' : 'No se pudo abrir la cámara. Intenta de nuevo.'));
  }
}

start.addEventListener('click', () => current ? stopSession() : openCamera());
direction.addEventListener('click', () => {
  source = source === 'COP' ? 'USD' : 'COP';
  direction.firstChild.textContent = source === 'COP' ? 'COP → USD ' : 'USD → COP ';
  renderResult();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && current) stopSession();
});
addEventListener('pagehide', () => { if (current) stopSession(); });
loadRate();
