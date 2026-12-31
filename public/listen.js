const $ = (id) => document.getElementById(id);
const { captions } = await (await fetch('/api/languages')).json();

// Private windows and some phones refuse storage. Reading must work anyway.
const memory = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {}
  },
};

let stream = null;
let following = true;

const buttons = captions.map((language, i) => {
  const button = document.createElement('button');
  button.innerHTML = '<span class="number"></span><span class="native"></span>';
  button.firstChild.textContent = i + 1;
  button.lastChild.textContent = language.native;
  button.lastChild.lang = language.code;
  button.onclick = () => tune(language);
  $('dial').append(button);
  return { button, language };
});

function follow() {
  if (following) $('captions').scrollTop = $('captions').scrollHeight;
  $('latest').hidden = following;
}

function setPartial(text) {
  let line = $('captions').querySelector('.partial');
  if (!text) return line?.remove();
  if (!line) {
    line = document.createElement('p');
    line.className = 'partial';
    $('captions').append(line);
  }
  $('captions').querySelector('.empty')?.remove();
  line.textContent = text;
}

function addLine(text) {
  setPartial('');
  $('captions').querySelector('.empty')?.remove();
  $('captions').querySelector('.newest')?.classList.remove('newest');
  const line = document.createElement('p');
  line.className = 'newest';
  line.textContent = text;
  $('captions').append(line);
}

function showEmpty() {
  const line = document.createElement('p');
  line.className = 'empty';
  line.lang = 'en';
  line.dir = 'ltr';
  line.textContent = 'The captions start when the speaker does.';
  $('captions').replaceChildren(line);
}

function tune(language) {
  stream?.close();
  memory.set('language', language.code);
  for (const { button, language: other } of buttons) {
    button.setAttribute('aria-pressed', String(other === language));
  }
  $('captions').lang = language.code;
  $('captions').dir = language.rtl ? 'rtl' : 'ltr';
  following = true;
  showEmpty();

  // EventSource reconnects by itself and tells the server the last line it got.
  stream = new EventSource(`/captions?lang=${language.code}`);
  stream.onopen = () => {
    $('status').textContent = 'Connected';
    $('status').className = '';
  };
  stream.onerror = () => {
    $('status').textContent = 'Connection lost. Trying again.';
    $('status').className = 'lost';
  };
  stream.addEventListener('line', ({ data }) => {
    addLine(JSON.parse(data).text);
    follow();
  });
  stream.addEventListener('partial', ({ data }) => {
    setPartial(JSON.parse(data).text);
    follow();
  });
  stream.addEventListener('clear', () => {
    following = true;
    showEmpty();
    follow();
  });
}

$('captions').addEventListener('scroll', () => {
  const { scrollTop, scrollHeight, clientHeight } = $('captions');
  following = scrollHeight - scrollTop - clientHeight < 60;
  $('latest').hidden = following;
});
$('latest').onclick = () => {
  following = true;
  follow();
};

let size = Number(memory.get('size')) || 1;
function resize(by) {
  size = Math.min(2, Math.max(0.7, size + by));
  memory.set('size', size.toFixed(2));
  $('captions').style.setProperty('--size', size);
  follow();
}
$('smaller').onclick = () => resize(-0.15);
$('larger').onclick = () => resize(0.15);
resize(0);

// First visit: the phone's own language, if there is a channel for it.
const wanted = [
  new URLSearchParams(location.search).get('lang'),
  memory.get('language'),
  ...navigator.languages.map((l) => l.split('-')[0]),
];
tune(wanted.map((code) => captions.find((l) => l.code === code)).find(Boolean) ?? captions[0]);
