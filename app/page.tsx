'use client';

import { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';

export interface Contact {
  name: string;
  number: string;
  rawNumber: string;
}

function normalizePhone(num: string): string {
  const digits = num.replace(/\D/g, '');
  if (digits.length >= 10) {
    if (digits.startsWith('0')) return digits.slice(1);
    if (!digits.startsWith('91') && digits.length === 10) return '91' + digits;
    return digits;
  }
  return digits;
}

function parseExcelFile(file: File): Promise<Contact[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = e.target?.result;
        if (!data) {
          reject(new Error('Could not read file'));
          return;
        }
        const workbook = XLSX.read(data, { type: 'binary' });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows: unknown[][] = XLSX.utils.sheet_to_json(firstSheet, {
          header: 1,
          defval: '',
        }) as unknown[][];

        if (rows.length < 2) {
          resolve([]);
          return;
        }

        const headers = (rows[0] as string[]).map((h) =>
          String(h || '').toLowerCase().trim()
        );
        const nameKeys = ['name', 'nama', 'full name', 'fullname', 'contact name', 'customer name'];
        const numKeys = ['number', 'phone', 'mobile', 'phone number', 'contact', 'whatsapp', 'no', 'no.', 'telephone'];

        let nameCol = -1;
        let numCol = -1;

        for (let i = 0; i < headers.length; i++) {
          const h = headers[i];
          if (nameCol === -1 && nameKeys.some((k) => h.includes(k) || k.includes(h)))
            nameCol = i;
          if (numCol === -1 && numKeys.some((k) => h.includes(k) || k.includes(h)))
            numCol = i;
        }

        if (numCol === -1) {
          numCol = headers.findIndex((h) => /number|phone|mobile|\d/.test(h));
          if (numCol === -1) numCol = 0;
        }
        if (nameCol === -1) {
          nameCol = nameCol === -1 ? (numCol === 0 ? 1 : 0) : nameCol;
        }

        const contacts: Contact[] = [];
        for (let r = 1; r < rows.length; r++) {
          const row = rows[r] as unknown[];
          const rawNumber = String(row[numCol] ?? '').trim();
          const name = String(row[nameCol] ?? '').trim() || `Contact ${r}`;
          const number = normalizePhone(rawNumber);
          if (number.length >= 10) {
            contacts.push({ name, number, rawNumber });
          }
        }
        resolve(contacts);
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsBinaryString(file);
  });
}

type SendStatus = 'idle' | 'sending' | 'done' | 'error';

export default function Home() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [waReady, setWaReady] = useState(false);
  const [waQr, setWaQr] = useState<string | null>(null);
  const [waError, setWaError] = useState<string | null>(null);
  const [sendStatus, setSendStatus] = useState<Record<number, SendStatus>>({});
  const [sendingAll, setSendingAll] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [receivedMessages, setReceivedMessages] = useState<{
    id?: string;
    from: string;
    author?: string;
    body: string;
    timestamp: string;
    isGroup?: boolean;
    mediaId?: string;
    mediaType?: string;
    mediaFilename?: string;
  }[]>([]);

  useEffect(() => {
    let t: ReturnType<typeof setInterval>;
    const poll = async () => {
      try {
        const res = await fetch('/api/whatsapp/status');
        const data = await res.json();
        setWaReady(Boolean(data.ready));
        setWaQr(data.qrDataUrl || null);
        setWaError(data.error || null);
      } catch {
        setWaError('WhatsApp server not running');
        setWaQr(null);
      }
    };
    poll();
    t = setInterval(poll, 2000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!waReady) return;
    const poll = async () => {
      try {
        const res = await fetch('/api/whatsapp/messages');
        const data = await res.json();
        if (Array.isArray(data.messages)) setReceivedMessages(data.messages);
      } catch {
        setReceivedMessages([]);
      }
    };
    poll();
    const t = setInterval(poll, 2000);
    return () => clearInterval(t);
  }, [waReady]);

  const onFile = useCallback(async (file: File | null) => {
    setError(null);
    setContacts([]);
    setFileName(null);
    setSendStatus({});
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (!['xlsx', 'xls'].includes(ext || '')) {
      setError('Please upload an Excel file (.xlsx or .xls)');
      return;
    }
    try {
      const parsed = await parseExcelFile(file);
      setContacts(parsed);
      setFileName(file.name);
      if (parsed.length === 0) setError('No valid contacts (number column with at least 10 digits) found.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to parse Excel');
    }
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const f = e.dataTransfer.files[0];
      if (f) onFile(f);
    },
    [onFile]
  );
  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(true);
  }, []);
  const onDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
  }, []);

  const sendToOne = useCallback(async (contact: Contact, index: number) => {
    const text = message.replace(/\{\{name\}\}/gi, contact.name).trim() || `Hi ${contact.name}`;
    setSendStatus((s) => ({ ...s, [index]: 'sending' }));
    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: contact.number, message: text }),
      });
      const data = await res.json();
      setSendStatus((s) => ({ ...s, [index]: data.ok ? 'done' : 'error' }));
    } catch {
      setSendStatus((s) => ({ ...s, [index]: 'error' }));
    }
  }, [message]);

  const sendToAll = useCallback(async () => {
    if (!message.trim()) {
      setError('Enter a message first');
      return;
    }
    setSendingAll(true);
    setError(null);
    for (let i = 0; i < contacts.length; i++) {
      const text = message.replace(/\{\{name\}\}/gi, contacts[i].name).trim() || `Hi ${contacts[i].name}`;
      setSendStatus((s) => ({ ...s, [i]: 'sending' }));
      try {
        const res = await fetch('/api/whatsapp/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ number: contacts[i].number, message: text }),
        });
        const data = await res.json();
        setSendStatus((s) => ({ ...s, [i]: data.ok ? 'done' : 'error' }));
      } catch {
        setSendStatus((s) => ({ ...s, [i]: 'error' }));
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    setSendingAll(false);
  }, [contacts, message]);

  const handleLogout = useCallback(async () => {
    setLoggingOut(true);
    try {
      await fetch('/api/whatsapp/logout', { method: 'POST' });
      setWaReady(false);
      setWaQr(null);
    } catch {
      setWaError('Logout request failed');
    } finally {
      setLoggingOut(false);
    }
  }, []);

  return (
    <main className="min-h-screen p-6 md:p-10 max-w-4xl mx-auto">
      <header className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white mb-1">
          WhatsApp Message Sender
        </h1>
        <p className="text-slate-400">
          Upload an Excel file with <strong>Number</strong> and <strong>Name</strong>. Messages are sent via <strong>whatsapp-web.js</strong>.
        </p>
      </header>

      {!waReady && (
        <section className="mb-6 p-6 rounded-xl bg-slate-800/50 border border-slate-600">
          <h2 className="text-lg font-semibold text-slate-200 mb-2">Connect WhatsApp</h2>
          <p className="text-slate-400 text-sm mb-3">Use this page at <strong className="text-slate-300">http://localhost:3000</strong> (not 3001) to see the QR here.</p>
          {waError && !waQr && (
            <p className="text-amber-400 text-sm mb-3">
              {waError} Start the WhatsApp server in a separate terminal: <code className="bg-slate-700 px-1 rounded">npm run wa</code>. You can scan the QR shown in that terminal.
            </p>
          )}
          {waQr ? (
            <>
              <p className="text-slate-400 text-sm mb-3">Scan this QR code with WhatsApp on your phone (Linked Devices).</p>
              <div className="inline-block p-4 bg-white rounded-lg">
                <img src={waQr} alt="WhatsApp QR" className="w-64 h-64" />
              </div>
            </>
          ) : !waError ? (
            <p className="text-slate-400">Waiting for QR from WhatsApp server…</p>
          ) : null}
          <p className="text-slate-500 text-xs mt-3">If the QR does not appear above, scan the one in the terminal where you ran <code>npm run wa</code>.</p>
        </section>
      )}

      {waReady && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <p className="text-green-400 text-sm">WhatsApp connected. You can upload Excel and send messages.</p>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="ml-auto px-4 py-2 rounded-lg text-sm font-medium bg-red-500/20 text-red-300 border border-red-500/50 hover:bg-red-500/30 disabled:opacity-50"
            >
              {loggingOut ? 'Logging out…' : 'Logout'}
            </button>
          </div>

          <section
            className={`drop-zone rounded-xl p-8 text-center cursor-pointer mb-6 ${dragOver ? 'drag-over' : ''} bg-slate-800/50 border-slate-600`}
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onClick={() => document.getElementById('excel-input')?.click()}
          >
            <input
              id="excel-input"
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => onFile(e.target.files?.[0] ?? null)}
            />
            <p className="text-slate-300 mb-1">
              Drop your Excel file here or click to browse
            </p>
            <p className="text-sm text-slate-500">
              .xlsx or .xls — columns like &quot;Number&quot;, &quot;Phone&quot;, &quot;Name&quot; will be detected
            </p>
            {fileName && (
              <p className="mt-3 text-green-400 text-sm font-medium">
                Loaded: {fileName} — {contacts.length} contact(s)
              </p>
            )}
          </section>

          {error && (
            <div className="mb-4 p-4 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200 text-sm">
              {error}
            </div>
          )}

          {contacts.length > 0 && (
            <>
              <div className="mb-4">
                <label className="block text-sm font-medium text-slate-300 mb-2">
                  Message. Use <code className="bg-slate-700 px-1 rounded">{'{{name}}'}</code> for contact name
                </label>
                <textarea
                  className="w-full h-24 px-4 py-3 rounded-lg bg-slate-800 border border-slate-600 text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-green-500/50 focus:border-green-500"
                  placeholder="Hi {{name}}, ..."
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </div>

              <div className="mb-3 flex gap-2">
                <button
                  type="button"
                  onClick={sendToAll}
                  disabled={sendingAll || !message.trim()}
                  className="btn-whatsapp px-4 py-2 rounded-lg font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {sendingAll ? 'Sending…' : 'Send to all'}
                </button>
              </div>

              <div className="rounded-xl border border-slate-600 bg-slate-800/50 overflow-hidden">
                <div className="overflow-x-auto max-h-[50vh] overflow-y-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-700/80 sticky top-0">
                      <tr>
                        <th className="px-4 py-3 text-slate-300 font-medium">#</th>
                        <th className="px-4 py-3 text-slate-300 font-medium">Name</th>
                        <th className="px-4 py-3 text-slate-300 font-medium">Number</th>
                        <th className="px-4 py-3 text-slate-300 font-medium w-40">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {contacts.map((c, i) => (
                        <tr key={i} className="table-row border-t border-slate-600/80">
                          <td className="px-4 py-2 text-slate-400">{i + 1}</td>
                          <td className="px-4 py-2 text-slate-200">{c.name}</td>
                          <td className="px-4 py-2 text-slate-300 font-mono text-sm">{c.number}</td>
                          <td className="px-4 py-2">
                            {sendStatus[i] === 'sending' && <span className="text-slate-400 text-sm">Sending…</span>}
                            {sendStatus[i] === 'done' && <span className="text-green-400 text-sm">Sent</span>}
                            {sendStatus[i] === 'error' && <span className="text-red-400 text-sm">Failed</span>}
                            {sendStatus[i] !== 'sending' && sendStatus[i] !== 'done' && sendStatus[i] !== 'error' && (
                              <button
                                type="button"
                                onClick={() => sendToOne(c, i)}
                                className="btn-whatsapp inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium"
                              >
                                Send
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          <section className="mt-8 p-6 rounded-xl bg-slate-800/50 border border-slate-600">
            <h2 className="text-lg font-semibold text-slate-200 mb-2">Messages received</h2>
            <p className="text-slate-500 text-sm mb-3">Recent messages sent to you (updates every 2 seconds).</p>
            {receivedMessages.length === 0 ? (
              <div className="text-slate-500 text-sm space-y-1">
                <p>No messages yet.</p>
                <p className="text-slate-400 text-xs">• Restart the WhatsApp server (<code className="bg-slate-700 px-1 rounded">npm run wa</code>) so it listens for messages.</p>
                <p className="text-slate-400 text-xs">• Send a test message to your WhatsApp number from another phone.</p>
                <p className="text-slate-400 text-xs">• Check the terminal where <code>npm run wa</code> runs — when someone messages you, you should see <code>[Incoming] number : text</code> there.</p>
              </div>
            ) : (
              <ul className="space-y-3 max-h-64 overflow-y-auto">
                {receivedMessages.map((m, i) => (
                  <li key={m.id || i} className="p-3 rounded-lg bg-slate-700/50 border border-slate-600/80">
                    <div className="flex justify-between items-start gap-2">
                      <span className="text-green-400 font-mono text-sm">
                        {m.isGroup && m.author ? `${m.from} (from ${m.author})` : m.from}
                      </span>
                      <span className="text-slate-500 text-xs whitespace-nowrap">
                        {new Date(m.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-slate-200 text-sm mt-1 break-words">{m.body}</p>
                    {m.mediaId && (
                      <div className="mt-2">
                        {m.mediaType === 'image' ? (
                          <a href={`/api/whatsapp/media?id=${m.mediaId}`} target="_blank" rel="noopener noreferrer" className="block">
                            <img
                              src={`/api/whatsapp/media?id=${m.mediaId}`}
                              alt="Attachment"
                              className="max-w-full max-h-48 rounded object-contain bg-slate-800"
                            />
                          </a>
                        ) : (
                          <a
                            href={`/api/whatsapp/media?id=${m.mediaId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-sm text-green-400 hover:underline"
                          >
                            📎 {m.mediaFilename || (m.mediaType === 'video' ? 'Video' : m.mediaType === 'audio' ? 'Audio' : 'Document')}
                          </a>
                        )}
                      </div>
                    )}
                    {m.isGroup && !m.author && <span className="text-xs text-slate-500">Group</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
