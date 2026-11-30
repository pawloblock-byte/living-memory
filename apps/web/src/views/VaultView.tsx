import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileText, FolderLock, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { Empty } from '../components/Empty';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { addFileToVault, deleteVaultFile, downloadVaultFile, listVault, type VaultFile } from '../lib/vault';
import { bytes, dateTime } from '../lib/format';

export function VaultView() {
  const { t, lang } = useI18n();
  const { notify } = useApp();
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const locale = lang === 'ar' ? 'ar' : 'en';

  const reload = useCallback(async () => {
    setFiles(await listVault());
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const add = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setBusy(true);
    try {
      for (const f of Array.from(list)) {
        await addFileToVault(f);
      }
      await reload();
      notify(t('vault.added'));
    } catch (err) {
      notify(err instanceof Error ? err.message : t('toast.error'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const totalBytes = files.reduce((s, f) => s + f.size, 0);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>{t('vault.title')}</h1>
          <p>{t('vault.sub')}</p>
        </div>
        <span className="pill"><ShieldCheck size={13} /> AES-256-GCM</span>
      </div>

      <div className="note"><ShieldCheck size={16} /><span>{t('vault.note')}</span></div>

      <div
        className={`dropzone ${over ? 'over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }}
        onClick={() => inputRef.current?.click()}
      >
        <div className="dz-icon">{busy ? <span className="spinner" /> : <Upload size={22} />}</div>
        <div style={{ fontSize: 14 }}>{t('vault.drop')}</div>
        <div className="faint tiny" style={{ marginTop: 5 }}>{files.length} files · {bytes(totalBytes)} · {t('vault.encrypted')}</div>
      </div>
      <input ref={inputRef} type="file" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />

      {files.length === 0 ? (
        <div className="card"><Empty title={t('vault.empty')} hint={t('vault.note')} /></div>
      ) : (
        <div className="file-list">
          {files.map((f) => (
            <div className="file-item" key={f.id}>
              <div className="file-icon"><FileText size={17} /></div>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="clip" style={{ fontSize: 13.5 }}>{f.name}</div>
                <div className="faint tiny">{bytes(f.size)} · {dateTime(f.createdAt, locale)} · {f.type}</div>
              </div>
              <span className="badge badge-procedural"><FolderLock size={10} /> {t('vault.encrypted')}</span>
              <button className="icon-btn" title={t('vault.download')} onClick={() => void downloadVaultFile(f.id).catch((e) => notify(String(e), 'err'))}>
                <Download size={16} />
              </button>
              <button className="icon-btn danger" title={t('vault.delete')} onClick={() => void deleteVaultFile(f.id).then(reload).then(() => notify(t('common.done')))}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
