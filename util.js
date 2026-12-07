// Small helpers shared by the modules (no DOM state at import, so they load in Node tests too).

export function hex(s) {
  if (s.length % 2) return null;
  const b = new Uint8Array(s.length / 2);
  for (let i = 0; i < b.length; i++) { const v = parseInt(s.substr(2 * i, 2), 16); if (isNaN(v)) return null; b[i] = v; }
  return b;
}

/** Save text as a download (recordings, captures, config files). */
export function downloadText(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
