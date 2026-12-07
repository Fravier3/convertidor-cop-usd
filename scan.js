import { createPriceEngine } from './price-engine.js?v=1';

'use strict';

const panel = document.getElementById('scanPanel');
const $ = id => panel.querySelector('#' + id);
const video = $('video');
const guide = $('guide');
const start = $('start');
const direction = $('direction');
const result = $('result');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d', { willReadFrequently: true });
const clean = document.createElement('canvas');
const cleanContext = clean.getContext('2d', { willReadFrequently: true });
const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sourceAmount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const enginePath = 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist';
let engineLoading;
let priceEngine;
let priceEngineLoading;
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
  // Printed labels often separate raised cents from the whole amount.
  text = text.replace(/(\d[\d.,]*)\s*([⁰¹²³⁴⁵⁶⁷⁸⁹]{2})(?![⁰¹²³⁴⁵⁶⁷⁸⁹])/gu, (_, whole, cents) =>
    whole + '.' + Array.from(cents, digit => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(digit)).join(''));
  const currentPrice = text.match(/\b(?:now|ahora|precio|oferta)\s*:?\s*(?:(?:US|COP)\s*)?\$?\s*(\d[\d.,]*)(?!\p{L})/iu);
  if (currentPrice) {
    const value = parsePrice(currentPrice[1].replace(/[.,]+$/, ''));
    if (value !== null) return { value, multiple: false };
  }
  // A currency marker identifies a price among product numbers and other text.
  const marked = Array.from(text.matchAll(/(?:US\s*\$|COP\s*\$?|\$)\s*(\d[\d.,]*)|(\d[\d.,]*)\s*(?:USD|COP)\b/gi),
    match => match[1] || match[2]);
  const matches = marked.length ? marked : Array.from(text.matchAll(/(?:^|[^\p{L}\d.,])(\d[\d.,]*)(?![\p{L}\d.,])/gu), match => match[1]);
  const prices = new Set(matches.map(token => parsePrice(token.replace(/[.,]+$/, ''))).filter(price => price !== null));
  return { value: prices.size === 1 ? prices.values().next().value : null, multiple: prices.size > 1 };
}

function captureGuide() {
  const visible = video.getBoundingClientRect();
  const scale = Math.max(visible.width / video.videoWidth, visible.height / video.videoHeight);
  const left = (video.videoWidth * scale - visible.width) / (2 * scale);
  const top = (video.videoHeight * scale - visible.height) / (2 * scale);
  const width = visible.width / scale;
  const height = visible.height / scale;
  canvas.width = Math.min(960, Math.round(width));
  canvas.height = Math.round(canvas.width * height / width);
  context.drawImage(video, left, top, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function getPriceEngine() {
  if (!priceEngineLoading) {
    const engine = createPriceEngine();
    priceEngine = engine;
    priceEngineLoading = engine.ready.then(() => engine).catch(error => {
      engine.dispose();
      if (priceEngine === engine) {
        priceEngine = null;
        priceEngineLoading = null;
      }
      throw error;
    });
  }
  return priceEngineLoading;
}

async function getDigitWorker(session) {
  if (session.worker) return session.worker;
  const engine = await loadEngine();
  if (current !== session) return null;
  const worker = await engine.createWorker('eng', engine.OEM.LSTM_ONLY, {
    workerPath: enginePath + '/worker.min.js',
    corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.1.2',
    langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int'
  });
  if (current !== session) {
    await worker.terminate();
    return null;
  }
  session.worker = worker;
  await worker.setParameters({ tessedit_pageseg_mode: engine.PSM.SPARSE_TEXT, tessedit_char_whitelist: '' });
  return worker;
}

function selectPriceRegion(items, frame) {
  const candidates = [];
  for (const item of items) {
    if (item.score < 0.5 || !/\d/.test(item.text)) continue;
    const reading = scanPrice(item.text);
    if (reading.value === null && !/\$|\b(?:USD|COP|precio|now|ahora|oferta)\b/i.test(item.text)) continue;
    const xs = item.poly.map(point => point[0]);
    const ys = item.poly.map(point => point[1]);
    const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    const height = box.bottom - box.top;
    const marked = /\$|\b(?:USD|COP|precio|now|ahora|oferta)\b/i.test(item.text);
    if (!marked && /%|\d\s*(?:pulgadas|inch|cm|kg|gb|hz)\b|\d[/:-]\d/i.test(item.text)) continue;
    const centerDistance = Math.abs((box.top + box.bottom) / 2 - frame.height / 2) / frame.height;
    const currentLabel = /\b(?:now|ahora|precio|oferta)\b/i.test(item.text);
    const previousLabel = /\b(?:save|ahorra|antes|was|before)\b/i.test(item.text);
    const priority = (marked ? 2 : 0) + (currentLabel ? 1 : 0) - (previousLabel ? 3 : 0) +
      height / frame.height * 5 + item.score - centerDistance;
    candidates.push({ ...box, text: item.text, score: item.score, reading, priority });
  }
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0] || null;
}

async function readPrice(session, frame) {
  if (session.alternative) {
    if (!await getDigitWorker(session)) return { value: null, multiple: false };
    return readLegacyPrice(session, frame);
  }
  let items;
  try {
    items = await session.priceEngine.recognize(frame);
  } catch {
    if (current !== session) return { value: null, multiple: false };
    session.priceEngine.dispose();
    if (priceEngine === session.priceEngine) {
      priceEngine = null;
      priceEngineLoading = null;
    }
    session.alternative = true;
    status('Preparando lector alternativo…');
    if (!await getDigitWorker(session)) return { value: null, multiple: false };
    return readLegacyPrice(session, frame);
  }
  if (current !== session) return { value: null, multiple: false };
  const candidate = selectPriceRegion(items, frame);
  if (!candidate) return { value: null, multiple: false };
  const margin = Math.max(8, (candidate.bottom - candidate.top) * 0.25);
  const box = {
    left: Math.max(0, candidate.left - margin),
    right: Math.min(frame.width, candidate.right + margin),
    top: Math.max(0, candidate.top - margin),
    bottom: Math.min(frame.height, candidate.bottom + margin)
  };
  const priceImage = paddedImage(frame, box);
  const bands = cleanFrame(priceImage);
  let raised = splitRaisedCents(bands);
  if (!raised) raised = splitRaisedCents(cleanFrame(priceImage, 0.55));
  if (!raised) raised = splitRaisedCents(cleanFrame(priceImage, 0.75));
  if (raised || candidate.score < 0.88 || candidate.reading.value === null || /[°º⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(candidate.text)) {
    if (!await getDigitWorker(session)) return { value: null, multiple: false };
    let checked = await readLegacyPrice(session, priceImage);
    if (current !== session) return { value: null, multiple: false };
    if (checked.value === null) checked = await readLegacyPrice(session, frame);
    if (current !== session) return { value: null, multiple: false };
    return { ...checked, confidence: candidate.score };
  }
  return { ...candidate.reading, confidence: candidate.score };
}

function cleanFrame(frame, contrast = 0.65) {
  clean.width = Math.min(520, frame.width);
  clean.height = Math.round(frame.height * clean.width / frame.width);
  const { width, height } = clean;
  cleanContext.filter = 'blur(1.5px)';
  cleanContext.drawImage(frame, 0, 0, width, height);
  cleanContext.filter = 'none';
  const image = cleanContext.getImageData(0, 0, width, height);
  const gray = new Uint8Array(width * height);
  const horizontal = new Uint8Array(gray.length);
  const smooth = new Uint8Array(gray.length);
  const levels = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) {
    const offset = i * 4;
    gray[i] = (image.data[offset] * 77 + image.data[offset + 1] * 150 + image.data[offset + 2] * 29) >> 8;
  }
  // Averaging neighbors reduces the pixel grid when aiming at another screen.
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const luma = offset => gray[row + Math.max(0, Math.min(width - 1, x + offset))];
      horizontal[row + x] = (luma(-2) + 4 * luma(-1) + 6 * luma(0) + 4 * luma(1) + luma(2)) >> 4;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const luma = offset => horizontal[Math.max(0, Math.min(height - 1, y + offset)) * width + x];
      const i = y * width + x;
      smooth[i] = (luma(-2) + 4 * luma(-1) + 6 * luma(0) + 4 * luma(1) + luma(2)) >> 4;
      levels[smooth[i]]++;
    }
  }
  function percentile(fraction) {
    let remaining = gray.length * fraction;
    return levels.findIndex(count => (remaining -= count) <= 0);
  }
  const dark = percentile(0.1);
  const light = percentile(0.9);
  const background = percentile(0.5);
  const lightOnDark = background < 110;
  const threshold = lightOnDark ? background + (light - background) * 0.5 : light * contrast;
  const inkAt = i => lightOnDark ? smooth[i] > threshold : smooth[i] < threshold;
  const lines = [];
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = 0; x < width; x++) if (inkAt(y * width + x)) count++;
    if (count < width * 0.035) continue;
    const last = lines.at(-1);
    if (last && y - last.bottom <= 3) last.bottom = y + 1;
    else lines.push({ top: y, bottom: y + 1 });
  }
  // Read the main price line, excluding smaller product descriptions beneath it.
  const line = lines.reduce((best, next) => !best || next.bottom - next.top > best.bottom - best.top ? next : best, null);
  const bands = [];
  for (let x = 0; x < width; x++) {
    let count = 0;
    let top = height;
    let bottom = 0;
    for (let y = 0; y < height; y++) {
      const i = y * width + x;
      const ink = (!line || y >= line.top - Math.ceil((line.bottom - line.top) * 0.6) &&
        y < line.bottom + 2) && inkAt(i);
      image.data.fill(ink ? 0 : 255, i * 4, i * 4 + 3);
      if (!ink) continue;
      count++;
      top = Math.min(top, y);
      bottom = y + 1;
    }
    const lineHeight = line ? line.bottom - line.top : height;
    if (count < Math.max(4, Math.min(height * 0.085, lineHeight * 0.15))) continue;
    const last = bands.at(-1);
    if (last && x - last.right <= 2) {
      last.right = x + 1;
      last.top = Math.min(last.top, top);
      last.bottom = Math.max(last.bottom, bottom);
    } else {
      bands.push({ left: x, right: x + 1, top, bottom });
    }
  }
  cleanContext.putImageData(image, 0, 0);
  return bands.filter(band => band.right - band.left >= 4);
}

function splitRaisedCents(bands) {
  if (bands.length < 2) return null;
  const tall = bands.reduce((a, b) => a.bottom - a.top >= b.bottom - b.top ? a : b);
  const height = tall.bottom - tall.top;
  if (height < clean.height * 0.1) return null;
  const raised = ({ top, bottom }) => {
    const ratio = (bottom - top) / height;
    return ratio >= 0.32 && ratio <= 0.73 && Math.abs(top - tall.top) <= height * 0.25 &&
      tall.bottom - bottom > height * 0.22;
  };
  const centsStart = bands.findIndex((band, i) => i > 0 && band.left >= tall.right && raised(band));
  if (centsStart < 0) return null;
  const second = bands[centsStart + 1];
  const end = second && raised(second) && second.left - bands[centsStart].right <= height * 0.35 ? centsStart + 2 : centsStart + 1;
  bands = bands.slice(0, end);
  const lastCent = bands.at(-1);
  if (!raised(lastCent)) return null;
  const previous = bands.at(-2);
  const split = bands.length > 2 && raised(previous) && lastCent.left - previous.right <= height * 0.35 ? -2 : -1;
  const firstCent = bands.at(split);
  const main = bands.slice(0, split);
  if (firstCent.left - main.at(-1).right > height * 0.45) return null;
  // A small leading currency glyph can confuse the reading of the whole amount.
  if (main.length > 1 && raised(main[0]) && main[1].left - main[0].right < height * 0.4) main.shift();
  while (main.length > 1 && main[0].bottom - main[0].top < height * 0.75) main.shift();
  return [
    { left: main[0].left, right: main.at(-1).right, top: 0, bottom: clean.height },
    { left: firstCent.left, right: lastCent.right, top: Math.min(firstCent.top, lastCent.top), bottom: Math.max(firstCent.bottom, lastCent.bottom) }
  ];
}

function paddedImage(image, { left = 0, top = 0, right = image.width, bottom = image.height } = {}) {
  const padded = document.createElement('canvas');
  const border = 16;
  const width = right - left;
  const height = bottom - top;
  const scale = height < 64 ? Math.max(2, Math.ceil(72 / height)) : 1;
  padded.width = width * scale + border * 2;
  padded.height = height * scale + border * 2;
  const ctx = padded.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, padded.width, padded.height);
  ctx.drawImage(image, left, top, width, height, border, border, width * scale, height * scale);
  return padded;
}

function ocrPrice(data) {
  const reading = scanPrice(data.text);
  // An unrecognized raised glyph may be a cent digit. Do not silently drop it.
  if (/\d[°º⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(data.text) && !/\d[⁰¹²³⁴⁵⁶⁷⁸⁹]{2}/u.test(data.text)) {
    return { value: null, multiple: false };
  }
  const words = (data.blocks || []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words)));
  for (const word of words) {
    const symbols = (word.symbols || []).filter(symbol => /\d/.test(symbol.text));
    if (symbols.length < 3 || parsePrice(word.text.replace(/[^\d.,]/g, '')) !== reading.value) continue;
    const whole = symbols.slice(0, -2);
    const cents = symbols.slice(-2);
    const baseHeight = Math.max(...whole.map(symbol => symbol.bbox.y1 - symbol.bbox.y0));
    const baseline = Math.max(...whole.map(symbol => symbol.bbox.y1));
    if (cents.every(symbol => symbol.bbox.y1 - symbol.bbox.y0 < baseHeight * 0.8 && baseline - symbol.bbox.y1 > baseHeight * 0.15)) {
      const value = Number(whole.map(symbol => symbol.text).join('')) + Number(cents.map(symbol => symbol.text).join('')) / 100;
      return { value, multiple: false };
    }
  }
  // OCR can put the raised cents into a separate word or even a separate line.
  for (const word of words) {
    const amount = scanPrice(word.text).value;
    if (amount === null || amount !== reading.value || !Number.isInteger(amount)) continue;
    const height = word.bbox.y1 - word.bbox.y0;
    const raised = words.filter(other => {
      if (!/^\d{2}$/.test(other.text.trim())) return false;
      const box = other.bbox;
      return box.x0 >= word.bbox.x1 - height * 0.08 &&
        box.x0 - word.bbox.x1 < height * 0.5 &&
        box.y1 - box.y0 >= height * 0.25 && box.y1 - box.y0 < height * 0.8 &&
        word.bbox.y1 - box.y1 > height * 0.15 && Math.abs(box.y0 - word.bbox.y0) < height * 0.4;
    });
    if (raised.length === 1 && raised[0].confidence >= 55) {
      return { value: amount + Number(raised[0].text.trim()) / 100, multiple: false };
    }
  }
  return reading;
}

async function readLegacyPrice(session, frame) {
  const bands = cleanFrame(frame);
  let split = splitRaisedCents(bands);
  if (!split) split = splitRaisedCents(cleanFrame(frame, 0.55));
  if (!split) split = splitRaisedCents(cleanFrame(frame, 0.75));
  if (split) {
    const [main, cents] = split;
    const whole = (await session.worker.recognize(paddedImage(clean, main))).data;
    if (current !== session) return { value: null, multiple: false };
    const amount = scanPrice(whole.text);
    const ratio = frame.width / clean.width;
    const originalCents = {
      left: Math.max(0, cents.left - 2) * ratio,
      right: Math.min(clean.width, cents.right + 2) * ratio,
      top: Math.max(0, cents.top - 2) * ratio,
      bottom: Math.min(clean.height, cents.bottom + 2) * ratio
    };
    const { PSM } = window.Tesseract;
    for (const image of [paddedImage(clean, cents), paddedImage(frame, originalCents)]) {
      await session.worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_WORD, tessedit_char_whitelist: '0123456789' });
      if (current !== session) return { value: null, multiple: false };
      const fraction = (await session.worker.recognize(image)).data;
      if (current !== session) return { value: null, multiple: false };
      await session.worker.setParameters({ tessedit_pageseg_mode: PSM.RAW_LINE });
      const checkedFraction = (await session.worker.recognize(image)).data;
      if (current !== session) return { value: null, multiple: false };
      const digits = fraction.text.trim();
      if (whole.confidence >= 50 && fraction.confidence >= 55 && checkedFraction.confidence >= 50 &&
          checkedFraction.text.trim() === digits && /^\d{2}$/.test(digits) && Number.isInteger(amount.value)) {
        await session.worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, tessedit_char_whitelist: '' });
        return { value: amount.value + Number(digits) / 100, multiple: false };
      }
    }
    await session.worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, tessedit_char_whitelist: '' });
    return { value: null, multiple: amount.multiple };
  }
  const { data } = await session.worker.recognize(frame, {}, { text: true, blocks: true });
  const reading = ocrPrice(data);
  if (data.confidence >= 70 && reading.value !== null || current !== session) return reading;
  cleanFrame(frame, 0.55);
  await session.worker.setParameters({ tessedit_pageseg_mode: window.Tesseract.PSM.SINGLE_LINE });
  const fallback = (await session.worker.recognize(paddedImage(clean), {}, { text: true, blocks: true })).data;
  if (current !== session) return { value: null, multiple: false };
  await session.worker.setParameters({ tessedit_pageseg_mode: window.Tesseract.PSM.SPARSE_TEXT });
  const cleaned = ocrPrice(fallback);

  return { value: fallback.confidence >= 40 ? cleaned.value : null, multiple: cleaned.multiple };
}

function renderResult() {
  result.hidden = accepted === null;
  $('reset').disabled = accepted === null;
  if (accepted === null) return;
  $('detected').textContent = (source === 'USD' ? money : sourceAmount).format(accepted) + ' ' + source;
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
  while (current === session) {
    if (video.readyState >= 2 && video.videoWidth && video.videoHeight && video.clientWidth && video.clientHeight && !document.hidden) {
      const revision = session.revision;
      const { value: price, multiple } = await readPrice(session, captureGuide());
      if (current !== session) return;
      if (revision !== session.revision) { last = null; repeats = 0; continue; }
      repeats = price === last ? repeats + 1 : 1;
      last = price;
      if (price !== null && repeats >= 2 && accepted !== price) {
        accepted = price;
        renderResult();
        status('Precio detectado. Apunta a otro precio o pulsa Reset.');
      } else if (accepted === null) {
        status(multiple ? 'Acércate hasta que se vea un solo precio.' : 'Mantén el precio dentro del recuadro.');
      }
    }
    await new Promise(resolve => setTimeout(resolve, 80));
  }
}

async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia || !context) {
    status('La cámara no está disponible en este navegador.');
    return;
  }
  const session = { revision: 0 };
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
    const cameraTrack = stream.getVideoTracks()[0];
    const focusModes = cameraTrack?.getCapabilities?.().focusMode;
    if (focusModes?.includes('continuous')) {
      await cameraTrack.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      if (current !== session) return;
    }
    for (const track of stream.getVideoTracks()) {
      track.addEventListener('ended', () => {
        if (current === session) stopSession('Se interrumpió la cámara. Vuelve a activarla.');
      });
    }
    video.srcObject = stream;
    await video.play();
    if (current !== session) return;
    status('Cargando lector… La primera vez puede tardar unos segundos.');
    try {
      session.priceEngine = await getPriceEngine();
    } catch {
      if (current !== session) return;
      status('Preparando lector alternativo…');
      session.alternative = true;
      await getDigitWorker(session);
    }
    if (current !== session) return;
    status('Apunta al precio. También puedes acercarte para ampliar los números.');
    await scan(session);
  } catch (error) {
    if (current !== session) return;
    stopSession(error?.name === 'NotAllowedError'
      ? 'Permite el acceso a la cámara en Safari y vuelve a intentar.'
      : (session.stream ? 'El lector no pudo iniciarse. Intenta de nuevo con conexión.' : 'No se pudo abrir la cámara. Intenta de nuevo.'));
  }
}

$('reset').addEventListener('click', () => {
  accepted = null;
  if (current) current.revision++;
  renderResult();
  status(current ? 'Mantén el precio dentro del recuadro.' : 'Activa la cámara para leer un precio.');
});

document.addEventListener('scan-section', event => {
  if (!event.detail.active && current) stopSession();
});

start.addEventListener('click', () => current ? stopSession() : openCamera());
direction.addEventListener('click', () => {
  source = source === 'COP' ? 'USD' : 'COP';
  direction.classList.toggle('flipped', source === 'USD');
  direction.firstChild.textContent = source === 'COP' ? 'COP → USD ' : 'USD → COP ';
  renderResult();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && current) stopSession();
});
addEventListener('pagehide', () => {
  if (current) stopSession();
  priceEngine?.dispose();
  priceEngine = null;
  priceEngineLoading = null;
});
loadRate();
getPriceEngine().catch(() => {});
