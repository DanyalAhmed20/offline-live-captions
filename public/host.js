import { openMicrophone } from './microphone.js';

const $ = (id) => document.getElementById(id);
const { captions, spoken } = await (await fetch('/api/languages')).json();

let state = 'connecting';
let heardLanguage = spoken[0].code;
let microphone = null;
let startedAt = 0;
const rows = {};

// Spoken language choices
for (const { code, native } of spoken) {
  const label = document.createElement('label');
  label.innerHTML = '<input type="radio" name="spoken" /><span></span>';
  label.lastChild.textContent = native;
  label.lastChild.lang = code;
  const input = label.firstChild;
  input.checked = code === heardLanguage;
  input.onchange = () => (heardLanguage = code);
  $('spoken').append(label);
}

// One strip per language, numbered like the receivers at a conference
captions.forEach(({ code, name, native, rtl }, i) => {
  const row = document.createElement('article');
  row.className = 'channel';
  row.innerHTML = `
    <span class="number"></span>
    <div class="about"><b></b><span class="name"></span><span class="delay"></span></div>
    <p class="latest"></p>`;
  const [number, title, english, delay, latest] = ['.number', 'b', '.name', '.delay', '.latest'].map(
    (selector) => row.querySelector(selector),
  );
  number.textContent = i + 1;
  title.textContent = native;
  title.lang = latest.lang = code;
  latest.dir = rtl ? 'rtl' : 'ltr';
  rows[code] = { latest, delay, english, name: name === native ? '' : name };
  english.textContent = rows[code].name;
  $('channels').append(row);
});

fetch('/api/invite')
  .then((response) => response.json())
  .then(({ url, qr }) => {
    $('qr').innerHTML = qr;
    $('address').textContent = url.replace('http://', '');
    $('address').href = url;
    $('invite').hidden = false;
  });

function clock() {
  const s = Math.floor((Date.now() - startedAt) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function show(next) {
  state = next;
  document.body.dataset.state = state;
  const words = {
    connecting: 'Connecting',
    idle: 'Ready',
    busy: 'Running in another tab',
    loading: 'Loading the models',
    live: `Live ${clock()}`,
    finishing: 'Finishing the last sentence',
  };
  $('air-text').textContent = words[state];
  for (const id of ['mic', 'sample']) $(id).disabled = state !== 'idle';
  $('stop').hidden = state === 'idle';
  $('stop').disabled = state !== 'live';
  $('again').hidden = state !== 'idle';
}
setInterval(() => state === 'live' && show('live'), 500);

function problem(text) {
  $('problem').textContent = text;
  $('problem').hidden = !text;
  if (text) showTalk(false);
}

function showTalk(on) {
  $('before').hidden = on;
  $('during').hidden = !on;
}

function hear(text, partial) {
  const last = $('heard').lastElementChild;
  const line = last?.classList.contains('partial') ? last : document.createElement('p');
  if (partial && !text) return line.remove();
  line.textContent = text;
  line.lang = heardLanguage;
  line.classList.toggle('partial', partial);
  $('heard').append(line);
  while ($('heard').childElementCount > 12) $('heard').firstChild.remove();
}

function closeMicrophone() {
  microphone?.close();
  microphone = null;
}

const socket = new WebSocket(`ws://${location.host}/host`);
socket.binaryType = 'arraybuffer';
socket.onclose = () => {
  closeMicrophone();
  $('playback').pause();
  show('connecting');
  $('air-text').textContent = 'The server stopped. Start it, then reload.';
};
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.type === 'state') {
    if (message.state === 'live') {
      startedAt = Date.now();
      showTalk(true);
      if (message.source === 'sample' && state === 'loading') {
        $('playback').currentTime = 0;
        $('playback').play().catch(() => {}); // captions work without the sound
      }
    }
    if (message.state === 'finishing' || message.state === 'idle') {
      closeMicrophone();
      $('playback').pause();
    }
    show(message.state);
  } else if (message.type === 'line') {
    rows[message.lang].latest.textContent = message.text;
    if (message.lang === heardLanguage) hear(message.text, false);
  } else if (message.type === 'partial') {
    if (message.lang === heardLanguage) hear(message.text, true);
  } else if (message.type === 'clear') {
    $('heard').replaceChildren();
    for (const { latest, delay } of Object.values(rows)) latest.textContent = delay.textContent = '';
  } else if (message.type === 'shown') {
    rows[message.lang].delay.textContent = `${(message.delayMs / 1000).toFixed(1)} s after the words`;
  } else if (message.type === 'readers') {
    for (const [lang, count] of Object.entries(message.readers)) {
      const reading = count ? `${count} reading` : '';
      rows[lang].english.textContent = [rows[lang].name, reading].filter(Boolean).join(', ');
    }
  } else if (message.type === 'problem') {
    closeMicrophone();
    problem(message.text);
  }
};

function start(source) {
  problem('');
  show('loading');
  socket.send(JSON.stringify({ type: 'start', language: heardLanguage, source }));
}

$('sample').onclick = () => {
  // The sample is in English, whatever was picked for the microphone.
  document.querySelector('#spoken input').checked = true;
  heardLanguage = 'en';
  start('sample');
};
$('mic').onclick = async () => {
  try {
    microphone = await openMicrophone((samples) => {
      if (state === 'live' && socket.readyState === WebSocket.OPEN) socket.send(samples);
    });
    start('microphone');
  } catch (error) {
    problem(
      error.name === 'NotAllowedError'
        ? 'The browser blocked the microphone. Allow it in the address bar, then try again.'
        : 'No microphone found. Plug one in, or play the sample talk.',
    );
  }
};
$('stop').onclick = () => socket.send(JSON.stringify({ type: 'stop' }));
$('again').onclick = () => showTalk(false);
