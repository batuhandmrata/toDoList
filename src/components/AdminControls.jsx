import { useEffect, useRef, useState } from "react";
import { adminRequest } from "../utils/adminRequest";
import BackupDialog from "./BackupDialog";
import RestorePreview from "./RestorePreview";

function expiryFrom(result) {
  if (!result?.active) return null;
  const time = Date.parse(result.expiresAt);
  if (!Number.isFinite(time) || time <= Date.now()) throw new Error("Yönetici oturumu doğrulanamadı.");
  return time;
}

export default function AdminControls({ session, onSignOut }) {
  const [expires, setExpires] = useState(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const checkVersion = useRef(0);

  useEffect(() => {
    let active = true;
    async function check() {
      const version = ++checkVersion.current;
      try {
        const result = await adminRequest({ action: "status" });
        if (active && version === checkVersion.current) {
          const expiry = expiryFrom(result);
          setExpires(expiry);
          if (!expiry) {
            setBackupOpen(false);
            setRestoreOpen(false);
          }
        }
      } catch (checkError) {
        if (active && version === checkVersion.current) {
          setExpires(null);
          setBackupOpen(false);
          setRestoreOpen(false);
          setError(checkError instanceof Error ? checkError.message : "Yönetici oturumu kontrol edilemedi.");
        }
      }
    }
    check();
    const timer = window.setInterval(check, 30000);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [session.user.id]);

  useEffect(() => {
    if (!expires) return undefined;
    const timer = window.setTimeout(() => {
      setExpires(null);
      setBackupOpen(false);
      setRestoreOpen(false);
      setError("Yönetici oturumunun süresi doldu.");
    }, Math.max(0, expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expires]);

  async function login(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    checkVersion.current += 1;
    setError("");
    try {
      const result = await adminRequest({ action: "login", password });
      checkVersion.current += 1;
      setExpires(expiryFrom(result));
      setPassword("");
      setLoginOpen(false);
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Yönetici girişi başarısız.");
    } finally {
      setBusy(false);
    }
  }

  async function leaveAdmin() {
    if (busy) return;
    setBusy(true);
    checkVersion.current += 1;
    setError("");
    try {
      await adminRequest({ action: "logout" });
      checkVersion.current += 1;
      setExpires(null);
      setBackupOpen(false);
      setRestoreOpen(false);
      setBackupOpen(false);
      setRestoreOpen(false);
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : "Yönetici oturumu kapatılamadı.");
    } finally {
      setBusy(false);
    }
  }

  function expired() {
    checkVersion.current += 1;
    setExpires(null);
    setError("Yönetici oturumu sona erdi. Yeniden giriş yapın.");
  }

  return (
    <>
      {expires ? (
        <>
          <button className="btn btn-outline-light btn-sm" onClick={() => setBackupOpen(true)} type="button">Yedek al</button>
          <button className="btn btn-outline-light btn-sm" onClick={() => setRestoreOpen(true)} type="button">Geri yükle</button>
          <button className="btn btn-link btn-sm admin-link" disabled={busy} onClick={leaveAdmin} type="button">Yönetici Modundan Çık</button>
        </>
      ) : (
        <button className="btn btn-link btn-sm admin-link" onClick={() => { setError(""); setLoginOpen(true); }} type="button">
          <i aria-hidden="true" className="bi bi-lock" /> Yönetici Girişi
        </button>
      )}
      <button className="btn btn-outline-light btn-sm" disabled={busy} onClick={onSignOut} type="button">Çıkış Yap</button>
      {error && !loginOpen && <span className="admin-status-error" role="alert">{error}</span>}
      {loginOpen && (
        <div className="record-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) { setLoginOpen(false); setPassword(""); }
        }}>
          <section aria-labelledby="admin-title" aria-modal="true" className="record-modal backup-modal" role="dialog">
            <div className="record-modal-header">
              <h2 className="h4 mb-0" id="admin-title">Yönetici Girişi</h2>
              <button aria-label="Kapat" className="btn-close" disabled={busy} onClick={() => { setLoginOpen(false); setPassword(""); }} type="button" />
            </div>
            <form onSubmit={login}>
              <label className="form-label" htmlFor="admin-password">Yönetici şifresi</label>
              <input autoComplete="current-password" className="form-control" disabled={busy} id="admin-password" maxLength={1024} onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
              {error && <div className="alert alert-danger mt-3" role="alert">{error}</div>}
              <div className="backup-actions"><button className="btn btn-primary" disabled={busy} type="submit">{busy ? "Kontrol ediliyor..." : "Giriş Yap"}</button></div>
            </form>
          </section>
        </div>
      )}
      {expires && backupOpen && <BackupDialog onClose={() => setBackupOpen(false)} onExpired={expired} />}
      {expires && restoreOpen && <RestorePreview onClose={() => setRestoreOpen(false)} />}
    </>
  );
}
