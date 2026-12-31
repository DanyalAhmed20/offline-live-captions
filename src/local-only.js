// The speaker's page can use the microphone and start or stop the talk, so only
// the machine running the server may open it. Everyone else can only read.

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

function hostname(host) {
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return '';
  }
}

export function isFromThisMachine(req) {
  if (!LOOPBACK.has(req.socket.remoteAddress)) return false;
  // Checking the name as well stops another website, open in a browser on this
  // machine, from reaching the server through a domain that points here.
  if (!LOCAL_NAMES.has(hostname(req.headers.host))) return false;
  const { origin } = req.headers;
  return !origin || origin === `http://${req.headers.host}`;
}
