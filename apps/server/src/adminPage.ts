import { stripArchiveNameFromExecutablePath } from "@game-manager/shared";

let cachedAdminPage: string | null = null;

export function adminPage(): string {
  return (cachedAdminPage ??= buildAdminPage());
}

function adminNormalizeExecutablePathJs(): string {
  return stripArchiveNameFromExecutablePath.toString().replace("stripArchiveNameFromExecutablePath", "normalizeExecutablePath");
}

function buildAdminPage(): string {
  const normalizeExecutablePathJs = adminNormalizeExecutablePathJs();
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Game Manager Admin</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
    <style>
      :root {
        color-scheme: dark;
        font-family: Inter, ui-sans-serif, system-ui, sans-serif;
        --bg: #09090b;
        --bg-elevated: #0f0f12;
        --sidebar: #0c0c0f;
        --surface: #141418;
        --surface-hover: #1a1a1f;
        --border: #27272a;
        --border-soft: #1f1f23;
        --text: #fafafa;
        --text-secondary: #a1a1aa;
        --text-muted: #71717a;
        --accent: #3b82f6;
        --accent-hover: #60a5fa;
        --accent-soft: rgba(59, 130, 246, 0.12);
        --success: #22c55e;
        --success-soft: rgba(34, 197, 94, 0.12);
        --warning: #eab308;
        --warning-soft: rgba(234, 179, 8, 0.12);
        --danger: #ef4444;
        --danger-soft: rgba(239, 68, 68, 0.12);
        --sidebar-width: 220px;
        --header-height: 64px;
        --radius: 8px;
        --shadow: 0 8px 30px rgba(0, 0, 0, 0.35);
        background: var(--bg);
        color: var(--text);
        font-size: 14px;
        line-height: 1.45;
      }
      * { box-sizing: border-box; }
      body { margin: 0; min-height: 100vh; background: var(--bg); }
      button, input, textarea, select { font: inherit; color: inherit; }
      button { cursor: pointer; }
      button:disabled { opacity: 0.55; cursor: not-allowed; }
      input, textarea, select {
        width: 100%;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        padding: 8px 10px;
        background: var(--bg);
        outline: none;
      }
      textarea { min-height: 100px; resize: vertical; }
      input:focus, textarea:focus, select:focus {
        border-color: var(--accent);
        box-shadow: 0 0 0 3px var(--accent-soft);
      }
      h1, h2, h3, p { margin: 0; }
      a { color: inherit; }
      .hidden { display: none !important; }
      code {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        color: var(--text-secondary);
      }

      /* Login */
      .login-shell {
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        background:
          radial-gradient(ellipse 60% 40% at 50% 0%, rgba(59, 130, 246, 0.08), transparent 60%),
          var(--bg);
      }
      .login-card {
        width: min(380px, 100%);
        display: grid;
        gap: 14px;
        padding: 28px;
        border: 1px solid var(--border);
        border-radius: 12px;
        background: var(--bg-elevated);
        box-shadow: var(--shadow);
      }
      .login-card h1 { font-size: 22px; font-weight: 650; letter-spacing: -0.02em; }
      .login-card p { color: var(--text-secondary); font-size: 13px; }

      /* Shell */
      .app-shell {
        display: grid;
        grid-template-columns: var(--sidebar-width) minmax(0, 1fr);
        min-height: 100vh;
      }
      .sidebar {
        position: sticky;
        top: 0;
        height: 100vh;
        display: flex;
        flex-direction: column;
        gap: 20px;
        padding: 20px 12px;
        border-right: 1px solid var(--border-soft);
        background: var(--sidebar);
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 4px 8px;
      }
      .brand-mark {
        width: 28px;
        height: 28px;
        display: grid;
        place-items: center;
        border-radius: 8px;
        background: var(--accent-soft);
        color: var(--accent);
        font-weight: 700;
        font-size: 12px;
      }
      .brand strong { display: block; font-size: 13px; font-weight: 650; }
      .brand span { display: block; color: var(--text-muted); font-size: 11px; font-weight: 500; }
      .nav {
        display: flex;
        flex-direction: column;
        gap: 2px;
        flex: 1;
      }
      .nav button {
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        border: 0;
        border-radius: var(--radius);
        padding: 8px 10px;
        background: transparent;
        color: var(--text-secondary);
        text-align: left;
        font-size: 13px;
        font-weight: 500;
        position: relative;
      }
      .nav button svg { width: 16px; height: 16px; flex: 0 0 auto; opacity: 0.85; }
      .nav button:hover { background: var(--surface); color: var(--text); }
      .nav button.active {
        background: var(--surface);
        color: var(--text);
      }
      .nav button.active::before {
        content: "";
        position: absolute;
        left: 0;
        top: 6px;
        bottom: 6px;
        width: 2px;
        border-radius: 2px;
        background: var(--accent);
      }
      .sidebar-foot { padding: 0 2px; }
      .main-wrap {
        min-width: 0;
        display: flex;
        flex-direction: column;
        min-height: 100vh;
      }
      .page-header {
        position: sticky;
        top: 0;
        z-index: 10;
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
        padding: 20px 28px 16px;
        border-bottom: 1px solid var(--border-soft);
        background: rgba(9, 9, 11, 0.92);
        backdrop-filter: blur(8px);
      }
      .page-header-copy { min-width: 0; }
      .eyebrow {
        margin-bottom: 4px;
        color: var(--text-muted);
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
      .page-header h1 {
        font-size: 22px;
        font-weight: 650;
        letter-spacing: -0.03em;
      }
      .page-header p {
        margin-top: 4px;
        color: var(--text-secondary);
        font-size: 13px;
      }
      .page-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      .content {
        flex: 1;
        padding: 20px 28px 40px;
        max-width: 1120px;
        width: 100%;
      }

      /* Buttons */
      .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        border-radius: var(--radius);
        padding: 7px 12px;
        font-size: 13px;
        font-weight: 550;
        border: 1px solid transparent;
        white-space: nowrap;
      }
      .btn-primary { background: var(--accent); color: white; }
      .btn-primary:hover { background: var(--accent-hover); }
      .btn-secondary {
        background: var(--surface);
        border-color: var(--border);
        color: var(--text);
      }
      .btn-secondary:hover { background: var(--surface-hover); }
      .btn-ghost {
        background: transparent;
        border-color: transparent;
        color: var(--text-secondary);
      }
      .btn-ghost:hover { background: var(--surface); color: var(--text); }
      .btn-danger {
        background: var(--danger-soft);
        border-color: rgba(239, 68, 68, 0.25);
        color: #fca5a5;
      }
      .btn-sm { padding: 5px 9px; font-size: 12px; }

      /* Cards / panels */
      .stats-grid {
        display: grid;
        grid-template-columns: repeat(6, minmax(0, 1fr));
        gap: 10px;
        margin-bottom: 20px;
      }
      .stat-card {
        padding: 14px;
        border: 1px solid var(--border-soft);
        border-radius: var(--radius);
        background: var(--bg-elevated);
      }
      .stat-card span {
        display: block;
        color: var(--text-muted);
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
      }
      .stat-card strong {
        display: block;
        margin-top: 8px;
        font-size: 24px;
        font-weight: 650;
        letter-spacing: -0.03em;
      }
      .panel {
        border: 1px solid var(--border-soft);
        border-radius: 10px;
        background: var(--bg-elevated);
        overflow: hidden;
      }
      .panel-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 14px;
        border-bottom: 1px solid var(--border-soft);
      }
      .panel-head h2 { font-size: 13px; font-weight: 600; }
      .panel-body { padding: 0; }
      .stack { display: grid; gap: 16px; }
      .empty {
        padding: 28px 16px;
        text-align: center;
        color: var(--text-muted);
        font-size: 13px;
      }

      /* Toolbar */
      .toolbar {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 12px;
      }
      .toolbar .search { flex: 1; min-width: 180px; max-width: 280px; }
      .filter-pills { display: flex; gap: 4px; flex-wrap: wrap; }
      .filter-pill {
        border: 1px solid var(--border);
        border-radius: 999px;
        padding: 5px 10px;
        background: transparent;
        color: var(--text-secondary);
        font-size: 12px;
        font-weight: 550;
      }
      .filter-pill.active {
        background: var(--accent-soft);
        border-color: rgba(59, 130, 246, 0.35);
        color: var(--accent-hover);
      }

      /* Table */
      .table-wrap { overflow-x: auto; }
      table.data {
        width: 100%;
        border-collapse: collapse;
        font-size: 13px;
      }
      table.data th {
        text-align: left;
        padding: 10px 12px;
        color: var(--text-muted);
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        border-bottom: 1px solid var(--border-soft);
        background: rgba(255, 255, 255, 0.015);
        white-space: nowrap;
      }
      table.data td {
        padding: 10px 12px;
        border-bottom: 1px solid var(--border-soft);
        vertical-align: middle;
      }
      table.data tr:last-child td { border-bottom: 0; }
      table.data tr:hover td { background: rgba(255, 255, 255, 0.02); }
      .thumb {
        width: 56px;
        height: 36px;
        border-radius: 6px;
        object-fit: cover;
        background: var(--surface);
        display: block;
      }
      .cell-title { font-weight: 550; }
      .cell-path {
        max-width: 180px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: var(--text-muted);
        font-size: 12px;
      }
      .cell-actions {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        justify-content: flex-end;
      }

      /* Badges */
      .badge {
        display: inline-flex;
        align-items: center;
        border-radius: 999px;
        padding: 2px 8px;
        font-size: 11px;
        font-weight: 600;
      }
      .badge.published { background: var(--success-soft); color: #86efac; }
      .badge.draft { background: rgba(255, 255, 255, 0.06); color: var(--text-muted); }
      .badge.disabled { background: var(--danger-soft); color: #fca5a5; }
      .badge.active { background: var(--success-soft); color: #86efac; }
      .badge.expired { background: rgba(255, 255, 255, 0.06); color: var(--text-muted); }
      .badge.exhausted { background: var(--warning-soft); color: #fde047; }

      /* Compact list rows (overview / codes) */
      .list-row {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 10px 14px;
        border-bottom: 1px solid var(--border-soft);
      }
      .list-row:last-child { border-bottom: 0; }
      .list-row:hover { background: rgba(255, 255, 255, 0.02); }
      .list-row img.thumb { flex: 0 0 auto; }
      .list-main { min-width: 0; flex: 1; }
      .list-main strong { display: block; font-size: 13px; font-weight: 550; }
      .list-main span { display: block; color: var(--text-muted); font-size: 12px; margin-top: 2px; }
      .code-block {
        padding: 14px;
        border-bottom: 1px solid var(--border-soft);
      }
      .code-block:last-child { border-bottom: 0; }
      .code-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }
      .code-title {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 13px;
        font-weight: 600;
        letter-spacing: 0.04em;
      }
      .code-meta { color: var(--text-muted); font-size: 12px; margin-top: 4px; }
      .code-assigned {
        margin-bottom: 8px;
      }
      .code-assigned-label {
        display: block;
        color: var(--text-muted);
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.02em;
        margin-bottom: 4px;
      }
      .code-assigned-row {
        display: flex;
        gap: 8px;
        align-items: center;
        flex-wrap: wrap;
      }
      .code-assigned-input {
        min-width: 160px;
        flex: 1;
        padding: 7px 10px;
        border-radius: 8px;
        border: 1px solid var(--border-soft);
        background: var(--bg);
        color: var(--text-primary);
        font-size: 13px;
      }
      .code-details {
        margin-top: 10px;
        display: grid;
        gap: 4px;
        color: var(--text-muted);
        font-size: 12px;
      }
      .code-details strong { color: var(--text-secondary); font-weight: 600; }
      .code-tools {
        display: grid;
        grid-template-columns: minmax(0, 1.4fr) repeat(2, minmax(0, 0.7fr)) minmax(0, 1fr) auto;
        gap: 10px;
        margin-bottom: 12px;
        padding: 14px;
        border: 1px solid var(--border-soft);
        border-radius: 10px;
        background: var(--bg-elevated);
      }
      label.field {
        display: grid;
        gap: 6px;
        color: var(--text-secondary);
        font-size: 12px;
        font-weight: 550;
      }
      label.field.field-disabled {
        opacity: 0.5;
      }
      .field-hint {
        margin: -4px 0 10px;
        color: var(--text-muted);
        font-size: 11px;
        line-height: 1.4;
      }

      /* Releases */
      .release-form { display: grid; gap: 12px; padding: 16px; }
      .release-actions { display: flex; gap: 8px; flex-wrap: wrap; }
      .release-preview {
        display: grid;
        gap: 8px;
        padding: 14px;
        border: 1px solid var(--border-soft);
        border-radius: var(--radius);
        background: var(--bg);
      }
      .release-preview .preview-row {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        font-size: 13px;
      }
      .release-preview .preview-row span { color: var(--text-muted); }
      .release-preview .preview-row strong { color: var(--text); font-weight: 550; text-align: right; word-break: break-word; }
      .release-preview code { color: var(--text-secondary); }
      .release-current-grid { display: grid; gap: 6px; padding: 14px; }
      .release-current-grid .preview-row {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        font-size: 13px;
      }
      .release-current-grid .preview-row span { color: var(--text-muted); }
      .release-current-grid .preview-row strong { color: var(--text); font-weight: 550; text-align: right; word-break: break-word; }
      .sha-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
      .badge.warning { background: var(--warning-soft); color: #fde047; }
      .badge.neutral { background: rgba(255, 255, 255, 0.06); color: var(--text-muted); }

      /* Drawer */
      .drawer-wrap {
        position: fixed;
        inset: 0;
        z-index: 40;
      }
      .drawer-backdrop {
        position: absolute;
        inset: 0;
        background: rgba(0, 0, 0, 0.55);
      }
      .drawer {
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        width: min(440px, 100vw);
        display: grid;
        grid-template-rows: auto 1fr auto;
        background: var(--bg-elevated);
        border-left: 1px solid var(--border);
        box-shadow: var(--shadow);
      }
      .drawer header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 16px 18px;
        border-bottom: 1px solid var(--border-soft);
      }
      .drawer header h2 { font-size: 16px; font-weight: 650; }
      .drawer-body {
        overflow: auto;
        padding: 16px 18px;
        display: grid;
        gap: 12px;
        align-content: start;
      }
      .drawer footer {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 8px;
        padding: 14px 18px;
        border-top: 1px solid var(--border-soft);
      }
      .cover-preview {
        display: grid;
        min-height: 140px;
        place-items: center;
        overflow: hidden;
        border: 1px dashed var(--border);
        border-radius: var(--radius);
        background: var(--bg);
        color: var(--text-muted);
        font-size: 12px;
      }
      .cover-preview img {
        width: 100%;
        height: 160px;
        object-fit: cover;
      }
      .split-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
      .split-row.validate { grid-template-columns: 1fr auto; align-items: end; }
      .switch-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 8px 0;
        color: var(--text-secondary);
        font-size: 13px;
      }
      .switch-row input { width: auto; }
      .error { color: #fca5a5; font-size: 12px; }
      .success { color: #86efac; font-size: 12px; }

      /* Modals / toasts */
      .confirm-wrap {
        position: fixed;
        inset: 0;
        z-index: 50;
        display: grid;
        place-items: center;
        padding: 24px;
      }
      .confirm-backdrop {
        position: absolute;
        inset: 0;
        background: rgba(0, 0, 0, 0.6);
      }
      .confirm-dialog {
        position: relative;
        width: min(400px, 100%);
        display: grid;
        gap: 12px;
        padding: 20px;
        border: 1px solid var(--border);
        border-radius: 12px;
        background: var(--bg-elevated);
        box-shadow: var(--shadow);
      }
      .confirm-dialog h2 { font-size: 16px; }
      .confirm-dialog p { color: var(--text-secondary); font-size: 13px; line-height: 1.5; }
      .confirm-code {
        display: block;
        padding: 10px 12px;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--bg);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 13px;
      }
      .confirm-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
      .toast-stack {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 60;
        display: grid;
        gap: 8px;
        width: min(320px, calc(100vw - 32px));
      }
      .toast {
        padding: 10px 12px;
        border: 1px solid var(--border);
        border-radius: var(--radius);
        background: var(--surface);
        box-shadow: var(--shadow);
        font-size: 13px;
        font-weight: 500;
      }
      .toast.error { color: #fca5a5; border-color: rgba(239, 68, 68, 0.3); }

      @media (max-width: 1100px) {
        .stats-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      }
      @media (max-width: 900px) {
        .app-shell { grid-template-columns: 1fr; }
        .sidebar { display: none; }
        .stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .code-tools { grid-template-columns: 1fr; }
        .content, .page-header { padding-left: 16px; padding-right: 16px; }
      }
    </style>
  </head>
  <body>
    <section id="login-shell" class="login-shell">
      <form id="login-card" class="login-card">
        <div class="brand">
          <div class="brand-mark">GM</div>
          <div><strong>Game Manager</strong><span>Admin</span></div>
        </div>
        <div>
          <h1>Sign in</h1>
          <p>Manage games, activation codes, devices, and Dropbox links.</p>
        </div>
        <label class="field">Password <input id="password" type="password" autocomplete="current-password" /></label>
        <button class="btn btn-primary" type="submit">Log in</button>
        <div id="login-message" class="error"></div>
      </form>
    </section>

    <section id="app-shell" class="app-shell hidden">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-mark">GM</div>
          <div><strong>Game Manager</strong><span>Admin</span></div>
        </div>
        <nav class="nav" aria-label="Admin">
          <button class="active" data-view-button="overview">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 2h5v5H2V2zm7 0h5v5H9V2zM2 9h5v5H2V9zm7 0h5v5H9V9z" stroke="currentColor" stroke-width="1.4"/></svg>
            Overview
          </button>
          <button data-view-button="games">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M5 8h6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
            Games
          </button>
          <button data-view-button="codes">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="2.5" y="4" width="11" height="8" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M5 8h.01M8 8h.01M11 8h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            Activation Codes
          </button>
          <button data-view-button="devices">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3" y="2" width="10" height="12" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M7 12h2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
            Devices
          </button>
          <button data-view-button="downloads">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2v8m0 0L5 7m3 3 3-3M3 12.5h10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
            Downloads
          </button>
          <button data-view-button="releases">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.8 13.5 5v6L8 14.2 2.5 11V5L8 1.8z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M2.7 5 8 8l5.3-3M8 8v6" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>
            Releases
          </button>
          <button data-view-button="settings">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="2.2" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
            Settings
          </button>
        </nav>
        <div class="sidebar-foot">
          <button id="logout" class="btn btn-ghost" style="width:100%;justify-content:flex-start">Log out</button>
        </div>
      </aside>

      <div class="main-wrap">
        <header class="page-header">
          <div class="page-header-copy">
            <p class="eyebrow" id="page-eyebrow">Admin</p>
            <h1 id="page-title">Overview</h1>
            <p id="page-description">Library health at a glance.</p>
          </div>
          <div class="page-actions">
            <button class="btn btn-secondary" data-refresh type="button">Refresh</button>
            <button id="add-game" class="btn btn-primary hidden" type="button">Add Game</button>
          </div>
        </header>

        <div class="content">
          <section id="view-overview" class="view">
            <div class="stats-grid">
              <article class="stat-card"><span>Total games</span><strong id="stat-games">0</strong></article>
              <article class="stat-card"><span>Published</span><strong id="stat-published">0</strong></article>
              <article class="stat-card"><span>Drafts</span><strong id="stat-drafts">0</strong></article>
              <article class="stat-card"><span>Disabled</span><strong id="stat-disabled">0</strong></article>
              <article class="stat-card"><span>Active codes</span><strong id="stat-codes">0</strong></article>
              <article class="stat-card"><span>Devices</span><strong id="stat-devices">0</strong></article>
            </div>
            <div class="stack">
              <div class="panel">
                <div class="panel-head"><h2>Recently updated games</h2></div>
                <div class="panel-body" id="overview-games"></div>
              </div>
              <div class="panel">
                <div class="panel-head"><h2>Recently created codes</h2></div>
                <div class="panel-body" id="overview-codes"></div>
              </div>
              <div class="panel">
                <div class="panel-head"><h2>Recent devices</h2></div>
                <div class="panel-body" id="overview-devices"></div>
              </div>
            </div>
          </section>

          <section id="view-games" class="view hidden">
            <div class="toolbar">
              <input id="game-search" class="search" placeholder="Search games..." />
              <div class="filter-pills" role="tablist" aria-label="Status filter">
                <button type="button" class="filter-pill active" data-status-filter="all">All</button>
                <button type="button" class="filter-pill" data-status-filter="published">Published</button>
                <button type="button" class="filter-pill" data-status-filter="draft">Drafts</button>
                <button type="button" class="filter-pill" data-status-filter="disabled">Disabled</button>
              </div>
            </div>
            <div class="panel">
              <div class="table-wrap">
                <table class="data">
                  <thead>
                    <tr>
                      <th></th>
                      <th>Title</th>
                      <th>Version</th>
                      <th>Size</th>
                      <th>Status</th>
                      <th>Dropbox path</th>
                      <th>Updated</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody id="games-table-body"></tbody>
                </table>
              </div>
              <div id="games-empty" class="empty hidden">No games match this filter.</div>
            </div>
          </section>

          <section id="view-codes" class="view hidden">
            <div class="code-tools">
              <label class="field">Assigned Name <input id="code-assigned-name" type="text" maxlength="80" placeholder="Optional — e.g. Kai, Family PC" /></label>
              <label class="field">How many <input id="code-count" type="number" min="1" max="50" value="1" /></label>
              <label class="field">Max uses <input id="code-uses" type="number" min="1" max="500" value="1" /></label>
              <label class="field">Expires <input id="code-expires" type="datetime-local" /></label>
              <button id="generate-codes" class="btn btn-primary" type="button">Generate</button>
            </div>
            <div id="code-message" style="margin-bottom:10px"></div>
            <div class="toolbar" style="margin-bottom:12px">
              <input id="code-search" class="search" placeholder="Search by assigned name, code, or PC name..." />
            </div>
            <div class="panel"><div class="panel-body" id="codes"></div></div>
          </section>

          <section id="view-devices" class="view hidden">
            <div class="panel"><div class="panel-body" id="devices"></div></div>
          </section>

          <section id="view-downloads" class="view hidden">
            <div class="panel"><div class="panel-body" id="downloads"></div></div>
          </section>

          <section id="view-releases" class="view hidden">
            <div class="stack">
              <div class="panel">
                <div class="panel-head"><h2>Current release</h2></div>
                <div class="panel-body" id="release-current"><div class="empty">Loading current release...</div></div>
              </div>

              <div class="panel">
                <div class="panel-head"><h2>Publish a new release</h2></div>
                <div class="release-form">
                  <p class="field-hint" style="margin:0 0 4px">
                    Enter the version, the Dropbox path or shared link to the built setup EXE, and optional notes.
                    The server validates the file, calculates its SHA-256, and publishes the updater manifest — you never edit latest.json by hand.
                  </p>
                  <label class="field">New version <input id="release-version" placeholder="0.6.0" maxlength="40" /></label>
                  <label class="field">Dropbox installer path or shared link
                    <input id="release-source" placeholder="/Software Releases/Game-Manager-Setup-0.6.1.exe or https://www.dropbox.com/s/..." maxlength="2000" />
                  </label>
                  <label class="field">Release notes (optional)
                    <textarea id="release-notes" maxlength="2000" placeholder="What changed in this release"></textarea>
                  </label>
                  <div class="release-actions">
                    <button id="release-validate" class="btn btn-secondary" type="button">Validate release</button>
                    <button id="release-publish" class="btn btn-primary" type="button" disabled>Publish release</button>
                    <button id="release-clear" class="btn btn-ghost" type="button">Clear form</button>
                  </div>
                  <div id="release-message"></div>
                  <div id="release-preview" class="release-preview hidden"></div>
                </div>
              </div>

              <div class="panel">
                <div class="panel-head"><h2>Release history</h2></div>
                <div class="panel-body" id="release-history"><div class="empty">No releases published yet.</div></div>
              </div>
            </div>
          </section>

          <section id="view-settings" class="view hidden">
            <div class="stack">
              <div class="panel">
                <div class="panel-head"><h2>Dropbox token</h2></div>
                <div class="list-row">
                  <div class="list-main">
                    <span>If downloads fail with Dropbox auth errors, generate a new access token with <code>files.metadata.read</code> and <code>files.content.read</code>, paste it into <code>DROPBOX_ACCESS_TOKEN</code> in <code>apps/server/.env</code>, and restart the server.</span>
                  </div>
                </div>
              </div>
              <div class="panel">
                <div class="panel-head"><h2>Server URL</h2></div>
                <div class="list-row">
                  <div class="list-main">
                    <span>Local desktop users should use <code>http://localhost:4177</code>. When hosting on PebbleHost, update the desktop app server URL to your hosted address.</span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </section>

    <section id="drawer-wrap" class="drawer-wrap hidden">
      <div class="drawer-backdrop" data-close-drawer></div>
      <form id="game-form" class="drawer">
        <header>
          <h2 id="drawer-title">Add game</h2>
          <button class="btn btn-ghost btn-sm" type="button" data-close-drawer aria-label="Close">✕</button>
        </header>
        <div class="drawer-body">
          <input id="game-id" type="hidden" />
          <div class="cover-preview" id="cover-preview">Cover preview</div>
          <label class="field">Thumbnail URL <input id="thumbnailUrl" placeholder="Optional for drafts" /></label>
          <label class="field">Game title <input id="title" placeholder="Untitled draft" /></label>
          <label class="field">Description <textarea id="description" placeholder="Optional for drafts"></textarea></label>
          <div class="split-row validate">
            <label class="field">Dropbox file <input id="dropboxPath" placeholder="/GAMES FOR MANAGER/MyGame.zip" /></label>
            <button id="validate-path" class="btn btn-secondary" type="button">Validate</button>
          </div>
          <div id="validate-message"></div>
          <label class="field">Launch executable (inside zip)
            <input id="executableRelativePath" placeholder="Hollow Knight Silksong.exe or Folder/Game.exe" />
          </label>
          <p class="field-hint">Path inside the archive only — do not include the .zip file name (Explorer shows ZipName.zip\\Folder\\Game.exe, but after extract it is just Folder\\Game.exe).</p>
          <div class="split-row">
            <label class="field" id="version-field">Version <input id="version" placeholder="1.0.0" /></label>
            <label class="field">Size <input id="sizeLabel" placeholder="2.1 GB" /></label>
          </div>
          <label class="switch-row">This game has no version <input id="hideVersion" type="checkbox" /></label>
          <label class="field">Status
            <select id="game-status">
              <option value="draft" selected>Draft</option>
              <option value="published">Published</option>
              <option value="disabled">Disabled</option>
            </select>
          </label>
          <label class="switch-row">Deluxe Edition <input id="isDeluxeEdition" type="checkbox" /></label>
          <label class="switch-row">Includes All DLC <input id="includesAllDLC" type="checkbox" /></label>
          <label class="switch-row">GOTY Edition <input id="isGotyEdition" type="checkbox" /></label>
          <label class="switch-row">Game of the YoRHa Edition <input id="isYorhaEdition" type="checkbox" /></label>
          <div id="game-message"></div>
        </div>
        <footer>
          <button class="btn btn-secondary" type="button" data-close-drawer>Cancel</button>
          <button id="save-draft" class="btn btn-secondary" type="button">Save Draft</button>
          <button id="save-changes" class="btn btn-secondary hidden" type="button">Save Changes</button>
          <button id="disable-game" class="btn btn-danger hidden" type="button">Disable</button>
          <button id="publish-game" class="btn btn-primary" type="submit">Publish Game</button>
        </footer>
      </form>
    </section>

    <section id="confirm-wrap" class="confirm-wrap hidden">
      <div class="confirm-backdrop" data-close-confirm></div>
      <div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">Confirm</h2>
        <p id="confirm-body"></p>
        <code id="confirm-code" class="confirm-code"></code>
        <div class="confirm-actions">
          <button class="btn btn-secondary" type="button" data-close-confirm>Cancel</button>
          <button id="confirm-action" class="btn btn-danger" type="button">Confirm</button>
        </div>
      </div>
    </section>

    <section id="unsaved-wrap" class="confirm-wrap hidden">
      <div class="confirm-backdrop" data-close-unsaved></div>
      <div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="unsaved-title">
        <h2 id="unsaved-title">Unsaved changes</h2>
        <p>You have unsaved changes in this game editor. What would you like to do?</p>
        <div class="confirm-actions">
          <button class="btn btn-secondary" type="button" data-close-unsaved>Keep editing</button>
          <button id="unsaved-draft" class="btn btn-secondary" type="button">Save Draft</button>
          <button id="unsaved-discard" class="btn btn-danger" type="button">Discard</button>
        </div>
      </div>
    </section>

    <div id="toast-stack" class="toast-stack" aria-live="polite"></div>

    <script>
      const state = {
        token: localStorage.getItem("adminToken") || "",
        games: [],
        codes: [],
        devices: [],
        downloads: [],
        releases: null,
        releasesLoading: false,
        validatedSnapshot: "",
        releaseValidationToken: "",
        stats: {},
        view: "overview",
        statusFilter: "all",
        drawerBaseline: "",
        drawerOpen: false,
        pendingConfirm: null
      };

      const pageMeta = {
        overview: { eyebrow: "Admin", title: "Overview", description: "Library health at a glance." },
        games: { eyebrow: "Library", title: "Games", description: "Manage published games, drafts, and disabled entries." },
        codes: { eyebrow: "Access", title: "Activation Codes", description: "Create and manage device activation codes." },
        devices: { eyebrow: "Access", title: "Devices", description: "Activated launchers linked to your codes." },
        downloads: { eyebrow: "Activity", title: "Downloads", description: "Recent secure download link requests." },
        releases: { eyebrow: "Updates", title: "Releases", description: "Publish desktop app updates from Dropbox." },
        settings: { eyebrow: "System", title: "Settings", description: "Server secrets stay in apps/server/.env." }
      };

      const $ = (id) => document.getElementById(id);

      function escapeHtml(value) {
        return String(value ?? "").replace(/[&<>"']/g, (char) => ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#039;"
        }[char]));
      }

      function setMessage(id, text, ok = false) {
        const el = $(id);
        el.textContent = text || "";
        el.className = ok ? "success" : "error";
      }

      async function api(path, options = {}) {
        const response = await fetch(path, {
          ...options,
          headers: {
            "Content-Type": "application/json",
            ...(state.token ? { Authorization: "Bearer " + state.token } : {}),
            ...(options.headers || {})
          }
        });
        if (response.status === 204) return null;
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || data.error || "Request failed");
        return data;
      }

      function showToast(text, isError = false) {
        const toast = document.createElement("div");
        toast.className = "toast" + (isError ? " error" : "");
        toast.textContent = text;
        $("toast-stack").appendChild(toast);
        window.setTimeout(() => toast.remove(), 3200);
      }

      function gameStatus(game) {
        if (game.status === "draft" || game.status === "published" || game.status === "disabled") return game.status;
        return game.enabled ? "published" : "disabled";
      }

      function codeStatus(code) {
        if (!code.enabled) return "Disabled";
        if (code.expiresAt && Date.parse(code.expiresAt) < Date.now()) return "Expired";
        if (code.uses >= code.maxUses) return "Exhausted";
        return "Active";
      }

      function formatPlatform(platform) {
        if (!platform) return "";
        if (platform === "win32") return "Windows";
        if (platform === "darwin") return "macOS";
        if (platform === "linux") return "Linux";
        return platform;
      }

      function formatRelativeTime(value) {
        const time = Date.parse(value);
        if (!Number.isFinite(time)) return "Unknown";
        const seconds = Math.round((Date.now() - time) / 1000);
        if (seconds < 60) return "just now";
        const minutes = Math.round(seconds / 60);
        if (minutes < 60) return minutes + "m ago";
        const hours = Math.round(minutes / 60);
        if (hours < 48) return hours + "h ago";
        return new Date(time).toLocaleDateString();
      }

      function formatBytes(size) {
        const value = Number(size);
        if (!Number.isFinite(value) || value <= 0) return "Unknown";
        const units = ["B", "KB", "MB", "GB", "TB"];
        let n = value;
        let i = 0;
        while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
        return n.toFixed(n >= 10 || i === 0 ? 0 : 1) + " " + units[i];
      }

      function shortSha(sha) {
        const value = String(sha || "");
        return value ? value.slice(0, 12) + "…" : "—";
      }

      function showAdmin(loggedIn) {
        $("login-shell").classList.toggle("hidden", loggedIn);
        $("app-shell").classList.toggle("hidden", !loggedIn);
      }

      function gamePayload(game, status) {
        return {
          title: game.title,
          description: game.description,
          thumbnailUrl: game.thumbnailUrl,
          dropboxPath: game.dropboxPath,
          version: game.version || "",
          hideVersion: Boolean(game.hideVersion),
          sizeLabel: game.sizeLabel || "",
          executableRelativePath: normalizeExecutablePath(game.executableRelativePath || ""),
          status,
          isDeluxeEdition: Boolean(game.isDeluxeEdition),
          includesAllDLC: Boolean(game.includesAllDLC),
          isGotyEdition: Boolean(game.isGotyEdition),
          isYorhaEdition: Boolean(game.isYorhaEdition)
        };
      }

      async function setGameStatusQuick(game, status) {
        await api("/api/admin/games/" + game.id, {
          method: "PUT",
          body: JSON.stringify(gamePayload(game, status))
        });
        await loadDashboard();
        showToast(status === "published" ? "Game published" : status === "disabled" ? "Game disabled" : "Game updated");
      }

      function openDisableConfirm(code) {
        state.pendingConfirm = { type: "disable-code", id: code.id, label: code.code };
        $("confirm-title").textContent = "Disable activation code?";
        $("confirm-body").textContent = "This code will no longer work for new device activations. Devices that are already activated will remain active.";
        $("confirm-code").textContent = code.code;
        $("confirm-code").classList.remove("hidden");
        $("confirm-action").disabled = false;
        $("confirm-action").textContent = "Disable code";
        $("confirm-wrap").classList.remove("hidden");
      }

      function openResetUsesConfirm(code) {
        state.pendingConfirm = { type: "reset-uses", id: code.id, label: code.code };
        $("confirm-title").textContent = "Refresh use count?";
        $("confirm-body").textContent =
          "This resets uses from " +
          code.uses +
          "/" +
          code.maxUses +
          " back to 0/" +
          code.maxUses +
          ". Already-activated devices stay active. The same code can be used for new activations again.";
        $("confirm-code").textContent = code.code;
        $("confirm-code").classList.remove("hidden");
        $("confirm-action").disabled = false;
        $("confirm-action").textContent = "Refresh uses";
        $("confirm-wrap").classList.remove("hidden");
      }

      function openDeleteCodeConfirm(code) {
        state.pendingConfirm = { type: "delete-code", id: code.id, label: code.code };
        $("confirm-title").textContent = "Delete activation code?";
        $("confirm-body").textContent = "This removes the code from admin history. Any remaining devices still linked to this code will also lose access.";
        $("confirm-code").textContent = code.code;
        $("confirm-code").classList.remove("hidden");
        $("confirm-action").disabled = false;
        $("confirm-action").textContent = "Delete code";
        $("confirm-wrap").classList.remove("hidden");
      }

      function openRevokeConfirm(device) {
        state.pendingConfirm = { type: "revoke-device", id: device.id, label: device.label };
        $("confirm-title").textContent = "Revoke device?";
        $("confirm-body").textContent = "This device will lose library access and return to the activation screen. The activation code itself will stay unchanged.";
        $("confirm-code").textContent = device.label;
        $("confirm-code").classList.remove("hidden");
        $("confirm-action").disabled = false;
        $("confirm-action").textContent = "Revoke device";
        $("confirm-wrap").classList.remove("hidden");
      }

      function openDeleteGameConfirm(game) {
        state.pendingConfirm = { type: "delete-game", id: game.id, label: game.title };
        $("confirm-title").textContent = "Delete game?";
        $("confirm-body").textContent = "This permanently removes the game from the library. Related download history for this game will also be cleared.";
        $("confirm-code").textContent = game.title;
        $("confirm-code").classList.remove("hidden");
        $("confirm-action").disabled = false;
        $("confirm-action").textContent = "Delete game";
        $("confirm-wrap").classList.remove("hidden");
      }

      function closeConfirm() {
        state.pendingConfirm = null;
        $("confirm-wrap").classList.add("hidden");
      }

      async function setCodeEnabled(id, enabled) {
        const updated = await api("/api/admin/activation-codes/" + id, {
          method: "PATCH",
          body: JSON.stringify({ enabled })
        });
        const index = state.codes.findIndex((item) => item.id === id);
        if (index >= 0) state.codes[index] = updated;
        else await loadDashboard();
        renderCodes();
        renderOverview();
      }

      async function resetCodeUses(id) {
        const updated = await api("/api/admin/activation-codes/" + id, {
          method: "PATCH",
          body: JSON.stringify({ resetUses: true })
        });
        const index = state.codes.findIndex((item) => item.id === id);
        if (index >= 0) state.codes[index] = updated;
        else await loadDashboard();
        renderCodes();
        renderOverview();
      }

      async function saveAssignedName(id) {
        const input = document.querySelector('[data-assigned-input="' + id + '"]');
        const assignedName = input && "value" in input ? String(input.value || "").trim() : "";
        const updated = await api("/api/admin/activation-codes/" + id, {
          method: "PATCH",
          body: JSON.stringify({ assignedName })
        });
        const index = state.codes.findIndex((item) => item.id === id);
        if (index >= 0) state.codes[index] = updated;
        else await loadDashboard();
        renderCodes();
        renderOverview();
        showToast(assignedName ? "Assigned name saved" : "Assigned name cleared");
      }

      async function deleteCode(id) {
        await api("/api/admin/activation-codes/" + id, { method: "DELETE" });
        await loadDashboard();
      }

      async function revokeDevice(id) {
        await api("/api/admin/devices/" + id, { method: "DELETE" });
        await loadDashboard();
      }

      async function loadDashboard() {
        const [stats, games, codes, devices, downloads] = await Promise.all([
          api("/api/admin/stats"),
          api("/api/admin/games"),
          api("/api/admin/activation-codes"),
          api("/api/admin/devices"),
          api("/api/admin/downloads")
        ]);
        state.stats = stats;
        state.games = games;
        state.codes = codes;
        state.devices = devices;
        state.downloads = downloads;
        renderAll();
      }

      async function refreshDashboard(button) {
        const buttons = Array.from(document.querySelectorAll("[data-refresh]"));
        buttons.forEach((item) => {
          item.disabled = true;
          if (item === button) item.textContent = "Refreshing...";
        });
        try {
          await loadDashboard();
          if (state.view === "releases") await loadReleases();
          showToast("Dashboard refreshed");
        } catch (error) {
          showToast(error.message || "Could not refresh dashboard", true);
        } finally {
          buttons.forEach((item) => {
            item.disabled = false;
            item.textContent = "Refresh";
          });
        }
      }

      function renderAll() {
        const stats = state.stats || {};
        const published = stats.publishedGames ?? state.games.filter((g) => gameStatus(g) === "published").length;
        const drafts = stats.draftGames ?? state.games.filter((g) => gameStatus(g) === "draft").length;
        const disabled = stats.disabledGames ?? state.games.filter((g) => gameStatus(g) === "disabled").length;
        $("stat-games").textContent = stats.totalGames ?? state.games.length;
        $("stat-published").textContent = published;
        $("stat-drafts").textContent = drafts;
        $("stat-disabled").textContent = disabled;
        $("stat-codes").textContent = stats.availableCodes ?? 0;
        $("stat-devices").textContent = stats.activeDevices ?? state.devices.length;
        renderOverview();
        renderGames();
        renderCodes();
        renderDevices();
        renderDownloads();
      }

      function renderOverview() {
        const recentGames = [...state.games]
          .sort((a, b) => Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0))
          .slice(0, 5);
        $("overview-games").innerHTML = recentGames.length
          ? recentGames.map((game) => {
              const status = gameStatus(game);
              return '<div class="list-row">' +
                '<img class="thumb" src="' + escapeHtml(game.thumbnailUrl) + '" alt="" onerror="this.style.visibility=\\'hidden\\'" />' +
                '<div class="list-main"><strong>' + escapeHtml(game.title) + '</strong><span>' +
                escapeHtml(game.hideVersion ? "No version required" : (game.version || "No version")) + " • " + formatRelativeTime(game.updatedAt || game.createdAt) +
                '</span></div><span class="badge ' + status + '">' + status + '</span></div>';
            }).join("")
          : '<div class="empty">No games yet.</div>';

        const recentCodes = [...state.codes]
          .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))
          .slice(0, 5);
        $("overview-codes").innerHTML = recentCodes.length
          ? recentCodes.map((code) => {
              const status = codeStatus(code);
              const label = (code.assignedName || "").trim();
              return '<div class="list-row"><div class="list-main"><strong class="code-title">' +
                escapeHtml(label || code.code) + '</strong><span>' +
                (label ? escapeHtml(code.code) + " • " : "") +
                code.uses + "/" + code.maxUses + " uses • " +
                formatRelativeTime(code.createdAt) + '</span></div><span class="badge ' +
                status.toLowerCase() + '">' + status + "</span></div>";
            }).join("")
          : '<div class="empty">No activation codes yet.</div>';

        const recentDevices = [...state.devices]
          .sort((a, b) => Date.parse(b.lastSeenAt || b.createdAt || 0) - Date.parse(a.lastSeenAt || a.createdAt || 0))
          .slice(0, 5);
        $("overview-devices").innerHTML = recentDevices.length
          ? recentDevices.map((device) =>
              '<div class="list-row"><div class="list-main"><strong>' + escapeHtml(device.label) +
              '</strong><span>' + escapeHtml(formatPlatform(device.platform) || "Unknown platform") +
              " • Last seen " + formatRelativeTime(device.lastSeenAt) + "</span></div></div>"
            ).join("")
          : '<div class="empty">No activated devices yet.</div>';
      }

      function renderGames() {
        const search = ($("game-search")?.value || "").toLowerCase().trim();
        const games = state.games.filter((game) => {
          const status = gameStatus(game);
          if (state.statusFilter !== "all" && status !== state.statusFilter) return false;
          if (!search) return true;
          return (
            game.title.toLowerCase().includes(search) ||
            (game.description || "").toLowerCase().includes(search) ||
            (game.dropboxPath || "").toLowerCase().includes(search)
          );
        });

        $("games-empty").classList.toggle("hidden", games.length > 0);
        $("games-table-body").innerHTML = games.map((game) => {
          const status = gameStatus(game);
          const actions = [];
          actions.push('<button class="btn btn-secondary btn-sm" data-edit="' + game.id + '">Edit</button>');
          if (status === "draft" || status === "disabled") {
            actions.push('<button class="btn btn-primary btn-sm" data-publish="' + game.id + '">Publish</button>');
          }
          if (status === "published") {
            actions.push('<button class="btn btn-secondary btn-sm" data-disable-game="' + game.id + '">Disable</button>');
          }
          actions.push('<button class="btn btn-danger btn-sm" data-delete="' + game.id + '">Delete</button>');
          return "<tr>" +
            '<td><img class="thumb" src="' + escapeHtml(game.thumbnailUrl) + '" alt="" onerror="this.style.visibility=\\'hidden\\'" /></td>' +
            '<td class="cell-title">' + escapeHtml(game.title) + "</td>" +
            "<td>" + escapeHtml(game.hideVersion ? "—" : (game.version || "—")) + "</td>" +
            "<td>" + escapeHtml(game.sizeLabel || "—") + "</td>" +
            '<td><span class="badge ' + status + '">' + status + "</span></td>" +
            '<td><div class="cell-path" title="' + escapeHtml(game.dropboxPath) + '">' + escapeHtml(game.dropboxPath) + "</div></td>" +
            "<td>" + formatRelativeTime(game.updatedAt || game.createdAt) + "</td>" +
            '<td><div class="cell-actions">' + actions.join("") + "</div></td>" +
            "</tr>";
        }).join("");
      }

      function renderCodes() {
        const query = (($("code-search") && $("code-search").value) || "").trim().toLowerCase();
        const filtered = state.codes.filter((code) => {
          if (!query) return true;
          const assigned = String(code.assignedName || "").toLowerCase();
          const codeText = String(code.code || "").toLowerCase();
          const devices = Array.isArray(code.devices) ? code.devices : [];
          const deviceMatch = devices.some((device) => String(device.label || "").toLowerCase().includes(query));
          return assigned.includes(query) || codeText.includes(query) || deviceMatch;
        });

        $("codes").innerHTML = filtered.map((code) => {
          const status = codeStatus(code);
          const devices = Array.isArray(code.devices) ? code.devices : [];
          const assignedName = String(code.assignedName || "");
          const deviceLines = devices.length
            ? devices.map((device) => {
                const platform = formatPlatform(device.platform);
                return '<div class="code-details">' +
                  "<div><strong>Registered Device:</strong> " + escapeHtml(device.label) + "</div>" +
                  (platform ? "<div><strong>Platform:</strong> " + escapeHtml(platform) + "</div>" : "") +
                  "<div><strong>Activated:</strong> " + new Date(device.createdAt).toLocaleDateString() + "</div>" +
                  "<div><strong>Last seen:</strong> " + formatRelativeTime(device.lastSeenAt) + "</div>" +
                  '<div style="margin-top:6px"><button class="btn btn-danger btn-sm" data-revoke-device="' +
                  escapeHtml(device.id) + '">Revoke device</button></div></div>';
              }).join("")
            : '<div class="code-details"><div><strong>Registered Device:</strong> Not activated</div></div>';
          const toggleButton = code.enabled
            ? '<button class="btn btn-danger btn-sm" data-disable-code="' + code.id + '">Disable</button>'
            : '<button class="btn btn-secondary btn-sm" data-enable-code="' + code.id + '">Re-enable</button>';
          const resetUsesButton = code.uses > 0
            ? '<button class="btn btn-secondary btn-sm" data-reset-uses="' + code.id + '">Refresh uses</button>'
            : "";
          const deleteButton = !code.enabled
            ? '<button class="btn btn-danger btn-sm" data-delete-code="' + code.id + '">Delete</button>'
            : "";
          return '<div class="code-block">' +
            '<div class="code-top"><div>' +
            '<div class="code-assigned">' +
              '<span class="code-assigned-label">Assigned Name</span>' +
              '<div class="code-assigned-row">' +
                '<input class="code-assigned-input" data-assigned-input="' + escapeHtml(code.id) + '" value="' + escapeHtml(assignedName) + '" maxlength="80" placeholder="Optional label" />' +
                '<button class="btn btn-secondary btn-sm" type="button" data-save-assigned="' + escapeHtml(code.id) + '">Save</button>' +
              '</div>' +
            '</div>' +
            '<div class="code-title">' + escapeHtml(code.code) + '</div>' +
            '<div class="code-meta">Uses ' + code.uses + "/" + code.maxUses +
            " • Created " + formatRelativeTime(code.createdAt) +
            '</div></div><div class="cell-actions"><span class="badge ' + status.toLowerCase() + '">' +
            status + '</span><button class="btn btn-secondary btn-sm" data-copy-code="' +
            escapeHtml(code.code) + '">Copy</button>' + resetUsesButton + toggleButton + deleteButton +
            "</div></div>" + deviceLines + "</div>";
        }).join("") || '<div class="empty">' + (query ? "No activation codes match this search." : "No activation codes yet.") + "</div>";
      }

      function renderDevices() {
        $("devices").innerHTML = state.devices.map((device) =>
          '<div class="list-row"><div class="list-main"><strong>' + escapeHtml(device.label) +
          "</strong><span>" + escapeHtml(formatPlatform(device.platform) || "Unknown platform") +
          " • Activated " + new Date(device.createdAt).toLocaleString() +
          " • Last seen " + formatRelativeTime(device.lastSeenAt) +
          '</span></div><button class="btn btn-danger btn-sm" data-revoke-device="' +
          escapeHtml(device.id) + '">Revoke</button></div>'
        ).join("") || '<div class="empty">No activated devices yet.</div>';
      }

      function renderDownloads() {
        $("downloads").innerHTML = state.downloads.map((download) =>
          '<div class="list-row"><div class="list-main"><strong>' + escapeHtml(download.gameTitle) +
          "</strong><span>" + escapeHtml(download.deviceLabel) + " • " +
          new Date(download.createdAt).toLocaleString() + "</span></div></div>"
        ).join("") || '<div class="empty">No downloads have been requested yet.</div>';
      }

      function previewRow(label, value, valueClass) {
        return '<div class="preview-row"><span>' + escapeHtml(label) + '</span><strong' +
          (valueClass ? ' class="' + valueClass + '"' : "") + ">" + value + "</strong></div>";
      }

      function renderReleaseCurrent() {
        const container = $("release-current");
        const data = state.releases;
        if (!data) {
          container.innerHTML = '<div class="empty">Loading current release...</div>';
          return;
        }
        if (!data.configured) {
          container.innerHTML = '<div class="empty">App updates are not configured. Set <code>DROPBOX_UPDATE_MANIFEST_PATH</code> in <code>apps/server/.env</code> and restart the server.</div>';
          return;
        }
        if (data.currentError) {
          container.innerHTML = '<div class="empty">' + escapeHtml(data.currentError) + "</div>";
          return;
        }
        const current = data.current;
        if (!current) {
          container.innerHTML = '<div class="empty">No release has been published yet.</div>';
          return;
        }
        const existsBadge = current.existsInDropbox
          ? '<span class="badge active">Installer present</span>'
          : '<span class="badge disabled">Installer missing</span>';
        container.innerHTML =
          '<div class="release-current-grid">' +
          previewRow("Version", escapeHtml(current.version)) +
          previewRow("Installer", escapeHtml(current.installerFileName)) +
          previewRow("Dropbox path", "<code>" + escapeHtml(current.installerPath) + "</code>") +
          previewRow("SHA-256", '<span class="sha-mono">' + escapeHtml(current.sha256) + "</span>") +
          previewRow("File size", escapeHtml(current.sizeBytes != null ? formatBytes(current.sizeBytes) : "Unknown")) +
          previewRow("Dropbox revision", escapeHtml(current.dropboxRev || "Unknown")) +
          previewRow("Dropbox modified", escapeHtml(current.dropboxServerModified ? new Date(current.dropboxServerModified).toLocaleString() : "Unknown")) +
          previewRow("Published", escapeHtml(current.publishedAt ? new Date(current.publishedAt).toLocaleString() : "Unknown")) +
          previewRow("Status", existsBadge) +
          (current.notes ? previewRow("Notes", escapeHtml(current.notes)) : "") +
          "</div>";
      }

      function renderReleaseHistory() {
        const container = $("release-history");
        const data = state.releases;
        const history = (data && Array.isArray(data.history)) ? data.history : [];
        if (!history.length) {
          container.innerHTML = '<div class="empty">No releases published yet.</div>';
          return;
        }
        container.innerHTML =
          '<div class="table-wrap"><table class="data"><thead><tr>' +
          "<th>Version</th><th>Installer</th><th>Published</th><th>Size</th><th>Revision</th><th>SHA-256</th><th>Status</th><th></th>" +
          "</tr></thead><tbody>" +
          history.map((release) => {
            const statusBadge = release.active
              ? '<span class="badge active">Active</span>'
              : (release.rolledBackAt ? '<span class="badge neutral">Superseded</span>' : '<span class="badge neutral">Inactive</span>');
            const rollback = release.active
              ? ""
              : '<button class="btn btn-secondary btn-sm" data-rollback-release="' + escapeHtml(release.id) + '">Rollback</button>';
            const deleteBtn = release.active
              ? ""
              : '<button class="btn btn-danger btn-sm" data-delete-release="' + escapeHtml(release.id) + '">Delete</button>';
            return "<tr>" +
              "<td class=\\"cell-title\\">" + escapeHtml(release.version) + "</td>" +
              "<td>" + escapeHtml(release.installerFileName) + "</td>" +
              "<td>" + escapeHtml(formatRelativeTime(release.publishedAt)) + "</td>" +
              "<td>" + escapeHtml(formatBytes(release.sizeBytes)) + "</td>" +
              "<td>" + escapeHtml(release.dropboxRev || "—") + "</td>" +
              '<td><span class="sha-mono">' + escapeHtml(shortSha(release.sha256)) +
              '</span> <button class="btn btn-ghost btn-sm" data-copy-sha="' + escapeHtml(release.sha256) + '">Copy</button></td>' +
              "<td>" + statusBadge + "</td>" +
              '<td><div class="cell-actions">' + rollback + deleteBtn + "</div></td>" +
              "</tr>";
          }).join("") +
          "</tbody></table></div>";
      }

      function renderReleases() {
        renderReleaseCurrent();
        renderReleaseHistory();
      }

      async function loadReleases() {
        state.releasesLoading = true;
        try {
          state.releases = await api("/api/admin/releases");
        } catch (error) {
          state.releases = { configured: false, current: null, currentError: error.message || "Could not load releases.", history: [] };
        } finally {
          state.releasesLoading = false;
          renderReleases();
        }
      }

      function releaseFormSnapshot() {
        return JSON.stringify({
          version: ($("release-version").value || "").trim(),
          installerSource: ($("release-source").value || "").trim(),
          notes: ($("release-notes").value || "").trim()
        });
      }

      function releaseFormBody() {
        return {
          version: ($("release-version").value || "").trim(),
          installerSource: ($("release-source").value || "").trim(),
          notes: ($("release-notes").value || "").trim()
        };
      }

      function invalidateReleasePreview() {
        // Any edit after a successful validation must re-lock Publish (never trust stale browser data).
        if (state.validatedSnapshot && releaseFormSnapshot() !== state.validatedSnapshot) {
          state.validatedSnapshot = "";
          state.releaseValidationToken = "";
          $("release-publish").disabled = true;
          $("release-preview").classList.add("hidden");
        }
      }

      function renderReleasePreview(preview) {
        const box = $("release-preview");
        const exeBadge = preview.isExe
          ? '<span class="badge active">Valid EXE</span>'
          : '<span class="badge disabled">Not an EXE</span>';
        const newerBadge = preview.isNewer
          ? '<span class="badge active">Newer</span>'
          : '<span class="badge warning">Not newer</span>';
        box.innerHTML =
          previewRow("Proposed version", escapeHtml(preview.version)) +
          previewRow("Current published version", escapeHtml(preview.currentVersion || "None")) +
          previewRow("Newer than current", newerBadge) +
          previewRow("Installer filename", escapeHtml(preview.installerFileName)) +
          previewRow("Resolved Dropbox path", "<code>" + escapeHtml(preview.installerPath) + "</code>") +
          previewRow("Installer size", escapeHtml(formatBytes(preview.sizeBytes))) +
          previewRow("Dropbox revision", escapeHtml(preview.dropboxRev || "Unknown")) +
          previewRow("Dropbox modified", escapeHtml(preview.dropboxServerModified ? new Date(preview.dropboxServerModified).toLocaleString() : "Unknown")) +
          previewRow("Valid EXE", exeBadge) +
          previewRow("Calculated SHA-256", '<span class="sha-mono">' + escapeHtml(preview.sha256) + "</span>");
        box.classList.remove("hidden");
      }

      async function validateRelease() {
        const button = $("release-validate");
        setMessage("release-message", "");
        state.validatedSnapshot = "";
        state.releaseValidationToken = "";
        $("release-publish").disabled = true;
        button.disabled = true;
        button.textContent = "Validating...";
        setMessage("release-message", "Downloading installer from Dropbox to verify SHA-256. Large files can take a minute…", true);
        try {
          const preview = await api("/api/admin/releases/validate", {
            method: "POST",
            body: JSON.stringify(releaseFormBody())
          });
          renderReleasePreview(preview);
          if (preview.isNewer && preview.isExe) {
            state.validatedSnapshot = releaseFormSnapshot();
            state.releaseValidationToken = preview.validationToken || "";
            $("release-publish").disabled = false;
            setMessage("release-message", "Validation passed. Publish is enabled for this exact Dropbox revision.", true);
          } else if (!preview.isNewer) {
            setMessage("release-message", "Version must be newer than the currently published version.");
          } else {
            setMessage("release-message", "The selected file must be a Windows installer EXE.");
          }
        } catch (error) {
          $("release-preview").classList.add("hidden");
          setMessage("release-message", error.message || "Validation failed.");
        } finally {
          button.disabled = false;
          button.textContent = "Validate release";
        }
      }

      async function publishRelease() {
        if (releaseFormSnapshot() !== state.validatedSnapshot) {
          setMessage("release-message", "Validate the release again before publishing.");
          $("release-publish").disabled = true;
          return;
        }
        const button = $("release-publish");
        button.disabled = true;
        button.textContent = "Publishing...";
        try {
          const result = await api("/api/admin/releases/publish", {
            method: "POST",
            body: JSON.stringify({ ...releaseFormBody(), validationToken: state.releaseValidationToken })
          });
          showToast("Release " + (result.release ? result.release.version : "") + " published");
          clearReleaseForm();
          await loadReleases();
        } catch (error) {
          setMessage("release-message", error.message || "The release could not be published. The current release was not changed.");
        } finally {
          button.textContent = "Publish release";
        }
      }

      function clearReleaseForm() {
        $("release-version").value = "";
        $("release-source").value = "";
        $("release-notes").value = "";
        state.validatedSnapshot = "";
        state.releaseValidationToken = "";
        $("release-publish").disabled = true;
        $("release-preview").classList.add("hidden");
        setMessage("release-message", "");
      }

      async function rollbackRelease(id) {
        await api("/api/admin/releases/" + id + "/rollback", { method: "POST" });
        await loadReleases();
      }

      async function deleteRelease(id) {
        await api("/api/admin/releases/" + id, { method: "DELETE" });
        await loadReleases();
      }

      function openRollbackConfirm(release) {
        state.pendingConfirm = { type: "rollback-release", id: release.id, label: release.version };
        $("confirm-title").textContent = "Roll back to this release?";
        $("confirm-body").textContent = "This republishes version " + release.version +
          " as the active update. Devices will be offered this installer on their next update check. The installer must still exist in Dropbox.";
        $("confirm-code").textContent = release.installerFileName + " (" + release.version + ")";
        $("confirm-code").classList.remove("hidden");
        $("confirm-action").disabled = false;
        $("confirm-action").textContent = "Roll back";
        $("confirm-wrap").classList.remove("hidden");
      }

      function openDeleteReleaseConfirm(release) {
        state.pendingConfirm = { type: "delete-release", id: release.id, label: release.version };
        $("confirm-title").textContent = "Delete this release?";
        $("confirm-body").textContent = "This removes version " + release.version +
          " from release history. The Dropbox installer file is not deleted. You can still roll back other versions.";
        $("confirm-code").textContent = release.installerFileName + " (" + release.version + ")";
        $("confirm-code").classList.remove("hidden");
        $("confirm-action").disabled = false;
        $("confirm-action").textContent = "Delete";
        $("confirm-wrap").classList.remove("hidden");
      }

      function setView(view) {
        state.view = view;
        document.querySelectorAll("[data-view-button]").forEach((button) => {
          button.classList.toggle("active", button.dataset.viewButton === view);
        });
        document.querySelectorAll(".view").forEach((section) => section.classList.add("hidden"));
        $("view-" + view).classList.remove("hidden");
        const meta = pageMeta[view] || pageMeta.overview;
        $("page-eyebrow").textContent = meta.eyebrow;
        $("page-title").textContent = meta.title;
        $("page-description").textContent = meta.description;
        $("add-game").classList.toggle("hidden", view !== "games" && view !== "overview");
        if (view === "releases") {
          renderReleases();
          void loadReleases();
        }
      }

      function syncVersionField() {
        const hidden = $("hideVersion").checked;
        const field = $("version-field");
        const input = $("version");
        input.disabled = hidden;
        if (hidden) input.value = "";
        if (field) field.classList.toggle("field-disabled", hidden);
      }

      function snapshotForm() {
        return JSON.stringify({
          thumbnailUrl: $("thumbnailUrl").value,
          title: $("title").value,
          description: $("description").value,
          dropboxPath: $("dropboxPath").value,
          executableRelativePath: $("executableRelativePath").value,
          version: $("version").value,
          hideVersion: $("hideVersion").checked,
          sizeLabel: $("sizeLabel").value,
          status: $("game-status").value,
          isDeluxeEdition: $("isDeluxeEdition").checked,
          includesAllDLC: $("includesAllDLC").checked,
          isGotyEdition: $("isGotyEdition").checked,
          isYorhaEdition: $("isYorhaEdition").checked
        });
      }

      function isDirty() {
        return snapshotForm() !== state.drawerBaseline;
      }

      function currentEditorStatus(game) {
        if (!game) return "draft";
        return gameStatus(game);
      }

      function syncDrawerActions(game) {
        const status = currentEditorStatus(game);
        const saveDraft = $("save-draft");
        const saveChanges = $("save-changes");
        const publish = $("publish-game");
        const disableBtn = $("disable-game");
        const draftOption = $("game-status").querySelector('option[value="draft"]');

        if (!game || status === "draft") {
          saveDraft.classList.remove("hidden");
          saveChanges.classList.add("hidden");
          disableBtn.classList.add("hidden");
          publish.classList.remove("hidden");
          publish.textContent = "Publish Game";
          publish.dataset.intent = "publish";
          if (draftOption) draftOption.disabled = false;
        } else if (status === "published") {
          saveDraft.classList.add("hidden");
          saveChanges.classList.remove("hidden");
          disableBtn.classList.remove("hidden");
          publish.classList.add("hidden");
          publish.dataset.intent = "preserve";
          if (draftOption) draftOption.disabled = true;
        } else {
          saveDraft.classList.remove("hidden");
          saveChanges.classList.remove("hidden");
          disableBtn.classList.add("hidden");
          publish.classList.remove("hidden");
          publish.textContent = "Publish";
          publish.dataset.intent = "publish";
          if (draftOption) draftOption.disabled = false;
        }
      }

      function openDrawer(game = null) {
        const draftOption = $("game-status").querySelector('option[value="draft"]');
        if (draftOption) draftOption.disabled = false;
        $("game-form").reset();
        $("game-id").value = game?.id || "";
        $("drawer-title").textContent = game ? "Edit game" : "Add game";
        $("thumbnailUrl").value = game?.thumbnailUrl || "";
        $("title").value = game?.title || "";
        $("description").value = game?.description || "";
        $("dropboxPath").value = game?.dropboxPath || "";
        $("executableRelativePath").value = game?.executableRelativePath || "";
        $("version").value = game?.version || "";
        $("hideVersion").checked = game ? Boolean(game.hideVersion) : false;
        $("sizeLabel").value = game?.sizeLabel || "";
        $("game-status").value = currentEditorStatus(game);
        $("isDeluxeEdition").checked = game ? Boolean(game.isDeluxeEdition) : false;
        $("includesAllDLC").checked = game ? Boolean(game.includesAllDLC) : false;
        $("isGotyEdition").checked = game ? Boolean(game.isGotyEdition) : false;
        $("isYorhaEdition").checked = game ? Boolean(game.isYorhaEdition) : false;
        syncVersionField();
        $("game-message").textContent = "";
        $("validate-message").textContent = "";
        syncDrawerActions(game);
        updatePreview();
        state.drawerBaseline = snapshotForm();
        state.drawerOpen = true;
        $("drawer-wrap").classList.remove("hidden");
      }

      function forceCloseDrawer() {
        $("drawer-wrap").classList.add("hidden");
        $("unsaved-wrap").classList.add("hidden");
        state.drawerOpen = false;
      }

      function requestCloseDrawer() {
        if (!isDirty()) {
          forceCloseDrawer();
          return;
        }
        const status = $("game-status").value;
        $("unsaved-draft").classList.toggle("hidden", status === "published");
        $("unsaved-wrap").classList.remove("hidden");
      }

      function resolveSaveStatus(intent) {
        if (intent === "draft") return "draft";
        if (intent === "publish") return "published";
        if (intent === "disable") return "disabled";
        return $("game-status").value || "published";
      }

      ${normalizeExecutablePathJs}

      function validateGameForPublish(body) {
        if (!(body.title || "").trim()) return "Title is required to publish.";
        if (!(body.description || "").trim()) return "Description is required to publish.";
        if (!(body.thumbnailUrl || "").trim()) return "Thumbnail URL is required to publish.";
        try {
          new URL(body.thumbnailUrl.trim());
        } catch {
          return "Thumbnail must be a valid URL.";
        }
        if (!(body.dropboxPath || "").trim()) return "Dropbox path is required to publish.";
        const exe = (body.executableRelativePath || "").trim();
        if (!exe) return "Executable path is required to publish (relative path inside the zip).";
        // Backslashes must be quadrupled inside the adminPage template literal so the browser receives "\\\\".
        if (exe.includes("..") || /^[a-zA-Z]:[\\\\/]/.test(exe) || exe.startsWith("/") || exe.startsWith("\\\\")) {
          return "Executable path must be relative inside the archive (no .. or absolute paths).";
        }
        const exeLower = exe.toLowerCase();
        if (exeLower.includes(".zip/") || exeLower.includes(".zip\\\\") || exeLower.includes(".7z/") || exeLower.includes(".rar/")) {
          return "Do not include the .zip file name in the launch path. Use the path inside the archive only (e.g. Folder/Game.exe or Game.exe).";
        }
        return "";
      }

      async function saveGame(intent) {
        const id = ($("game-id").value || "").trim();
        const status = resolveSaveStatus(intent);
        $("game-status").value = status;
        const body = {
          title: $("title").value,
          description: $("description").value,
          thumbnailUrl: $("thumbnailUrl").value,
          dropboxPath: $("dropboxPath").value,
          executableRelativePath: normalizeExecutablePath($("executableRelativePath").value),
          version: $("hideVersion").checked ? "" : $("version").value,
          hideVersion: $("hideVersion").checked,
          sizeLabel: $("sizeLabel").value,
          status,
          isDeluxeEdition: $("isDeluxeEdition").checked,
          includesAllDLC: $("includesAllDLC").checked,
          isGotyEdition: $("isGotyEdition").checked,
          isYorhaEdition: $("isYorhaEdition").checked
        };
        if (status === "published" || status === "disabled") {
          const publishError = validateGameForPublish(body);
          if (publishError) {
            setMessage("game-message", publishError);
            throw new Error(publishError);
          }
        }
        try {
          const saved = await api(id ? "/api/admin/games/" + id : "/api/admin/games", {
            method: id ? "PUT" : "POST",
            body: JSON.stringify(body)
          });
          if (!saved || !saved.id) throw new Error("The server did not return the saved game.");
          $("game-id").value = saved.id;
          await loadDashboard();
          const fresh = state.games.find((item) => item.id === saved.id) || saved;
          openDrawer(fresh);
          $("unsaved-wrap").classList.add("hidden");
          showToast(
            status === "draft"
              ? "Draft saved"
              : status === "published"
                ? id ? "Game published" : "Game created and published"
                : status === "disabled"
                  ? "Game disabled"
                  : "Game updated"
          );
        } catch (error) {
          setMessage("game-message", error.message);
          throw error;
        }
      }

      function updatePreview() {
        const url = $("thumbnailUrl").value;
        $("cover-preview").innerHTML = url
          ? '<img src="' + escapeHtml(url) + '" alt="" />'
          : "Cover preview";
      }

      $("login-card").addEventListener("submit", async (event) => {
        event.preventDefault();
        setMessage("login-message", "");
        const password = ($("password").value || "").trim();
        if (!password) {
          setMessage("login-message", "Enter the admin password.");
          return;
        }
        try {
          const data = await api("/api/admin/login", {
            method: "POST",
            body: JSON.stringify({ password })
          });
          state.token = data.token;
          localStorage.setItem("adminToken", state.token);
          showAdmin(true);
          try {
            await loadDashboard();
          } catch (dashError) {
            showToast(dashError.message || "Logged in, but dashboard failed to load.", true);
          }
        } catch (error) {
          state.token = "";
          localStorage.removeItem("adminToken");
          showAdmin(false);
          const message = error instanceof Error ? error.message : String(error);
          if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
            setMessage("login-message", "Could not reach the server. Is it running on port 4177?");
          } else if (/Too many requests|429/i.test(message)) {
            setMessage("login-message", "Too many login attempts. Wait a minute and try again.");
          } else {
            setMessage("login-message", message || "Invalid admin password.");
          }
        }
      });

      $("logout").addEventListener("click", () => {
        state.token = "";
        localStorage.removeItem("adminToken");
        showAdmin(false);
      });

      document.querySelectorAll("[data-view-button]").forEach((button) => {
        button.addEventListener("click", () => setView(button.dataset.viewButton));
      });

      document.querySelectorAll("[data-refresh]").forEach((button) => {
        button.addEventListener("click", () => void refreshDashboard(button));
      });

      document.querySelectorAll("[data-status-filter]").forEach((button) => {
        button.addEventListener("click", () => {
          state.statusFilter = button.dataset.statusFilter;
          document.querySelectorAll("[data-status-filter]").forEach((item) => {
            item.classList.toggle("active", item.dataset.statusFilter === state.statusFilter);
          });
          renderGames();
        });
      });

      $("add-game").addEventListener("click", () => openDrawer());
      $("thumbnailUrl").addEventListener("input", updatePreview);
      $("hideVersion").addEventListener("change", syncVersionField);
      $("game-search").addEventListener("input", renderGames);
      $("code-search").addEventListener("input", renderCodes);

      $("release-version").addEventListener("input", invalidateReleasePreview);
      $("release-source").addEventListener("input", invalidateReleasePreview);
      $("release-notes").addEventListener("input", invalidateReleasePreview);
      $("release-validate").addEventListener("click", () => void validateRelease());
      $("release-publish").addEventListener("click", () => void publishRelease());
      $("release-clear").addEventListener("click", clearReleaseForm);

      document.addEventListener("click", async (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.dataset.closeDrawer !== undefined) requestCloseDrawer();
        if (target.dataset.closeUnsaved !== undefined) $("unsaved-wrap").classList.add("hidden");
        if (target.dataset.closeConfirm !== undefined) closeConfirm();
        if (target.dataset.edit) {
          const game = state.games.find((item) => item.id === target.dataset.edit);
          if (game) openDrawer(game);
        }
        if (target.dataset.delete) {
          const game = state.games.find((item) => item.id === target.dataset.delete);
          if (game) openDeleteGameConfirm(game);
        }
        if (target.dataset.publish) {
          const game = state.games.find((item) => item.id === target.dataset.publish);
          if (!game) return;
          try {
            target.disabled = true;
            await setGameStatusQuick(game, "published");
          } catch (error) {
            showToast(error.message || "Could not publish game", true);
          } finally {
            target.disabled = false;
          }
        }
        if (target.dataset.disableGame) {
          const game = state.games.find((item) => item.id === target.dataset.disableGame);
          if (!game) return;
          try {
            target.disabled = true;
            await setGameStatusQuick(game, "disabled");
          } catch (error) {
            showToast(error.message || "Could not disable game", true);
          } finally {
            target.disabled = false;
          }
        }
        if (target.dataset.copyCode) {
          try {
            await navigator.clipboard.writeText(target.dataset.copyCode);
            showToast("Activation code copied");
          } catch {
            showToast("Could not copy activation code", true);
          }
        }
        if (target.dataset.saveAssigned) {
          try {
            target.disabled = true;
            await saveAssignedName(target.dataset.saveAssigned);
          } catch (error) {
            showToast(error.message || "Could not save assigned name", true);
          } finally {
            target.disabled = false;
          }
        }
        if (target.dataset.disableCode) {
          const code = state.codes.find((item) => item.id === target.dataset.disableCode);
          if (code) openDisableConfirm(code);
        }
        if (target.dataset.resetUses) {
          const code = state.codes.find((item) => item.id === target.dataset.resetUses);
          if (code) openResetUsesConfirm(code);
        }
        if (target.dataset.deleteCode) {
          const code = state.codes.find((item) => item.id === target.dataset.deleteCode);
          if (code) openDeleteCodeConfirm(code);
        }
        if (target.dataset.revokeDevice) {
          const fromCodes = state.codes.flatMap((code) => code.devices || []);
          const device =
            state.devices.find((item) => item.id === target.dataset.revokeDevice) ||
            fromCodes.find((item) => item.id === target.dataset.revokeDevice);
          if (device) openRevokeConfirm(device);
        }
        if (target.dataset.enableCode) {
          const button = target;
          button.disabled = true;
          try {
            await setCodeEnabled(target.dataset.enableCode, true);
            showToast("Activation code re-enabled");
          } catch {
            showToast("The activation code could not be re-enabled.", true);
          } finally {
            button.disabled = false;
          }
        }
        if (target.dataset.rollbackRelease) {
          const history = (state.releases && state.releases.history) || [];
          const release = history.find((item) => item.id === target.dataset.rollbackRelease);
          if (release) openRollbackConfirm(release);
        }
        if (target.dataset.deleteRelease) {
          const history = (state.releases && state.releases.history) || [];
          const release = history.find((item) => item.id === target.dataset.deleteRelease);
          if (release) openDeleteReleaseConfirm(release);
        }
        if (target.dataset.copySha) {
          try {
            await navigator.clipboard.writeText(target.dataset.copySha);
            showToast("SHA-256 copied");
          } catch {
            showToast("Could not copy SHA-256", true);
          }
        }
      });

      $("confirm-action").addEventListener("click", async () => {
        if (!state.pendingConfirm) return;
        const pending = state.pendingConfirm;
        const button = $("confirm-action");
        const originalLabel = button.textContent;
        button.disabled = true;
        button.textContent =
          pending.type === "revoke-device"
            ? "Revoking..."
            : pending.type === "delete-code" || pending.type === "delete-game" || pending.type === "delete-release"
              ? "Deleting..."
              : pending.type === "reset-uses"
                ? "Refreshing..."
                : pending.type === "rollback-release"
                  ? "Rolling back..."
                  : "Disabling...";
        try {
          if (pending.type === "disable-code") {
            await setCodeEnabled(pending.id, false);
            closeConfirm();
            showToast("Activation code disabled");
          } else if (pending.type === "reset-uses") {
            await resetCodeUses(pending.id);
            closeConfirm();
            showToast("Use count refreshed to 0");
          } else if (pending.type === "delete-code") {
            await deleteCode(pending.id);
            closeConfirm();
            showToast("Activation code deleted");
          } else if (pending.type === "revoke-device") {
            await revokeDevice(pending.id);
            closeConfirm();
            showToast("Device revoked");
          } else if (pending.type === "delete-game") {
            await api("/api/admin/games/" + pending.id, { method: "DELETE" });
            closeConfirm();
            showToast("Game deleted");
            await loadDashboard();
          } else if (pending.type === "rollback-release") {
            await rollbackRelease(pending.id);
            closeConfirm();
            showToast("Rolled back to " + pending.label);
          } else if (pending.type === "delete-release") {
            await deleteRelease(pending.id);
            closeConfirm();
            showToast("Deleted release " + pending.label);
          }
        } catch (error) {
          showToast(error.message || "Action failed", true);
        } finally {
          button.disabled = false;
          button.textContent = originalLabel;
        }
      });

      $("validate-path").addEventListener("click", async () => {
        try {
          setMessage("validate-message", "Checking Dropbox path...", true);
          const metadata = await api("/api/admin/dropbox/validate", {
            method: "POST",
            body: JSON.stringify({ dropboxPath: $("dropboxPath").value })
          });
          $("sizeLabel").value = metadata.sizeLabel || $("sizeLabel").value;
          setMessage("validate-message", "Found " + metadata.name + " • " + metadata.sizeLabel, true);
        } catch (error) {
          setMessage("validate-message", error.message);
        }
      });

      $("game-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const intent = $("publish-game").dataset.intent || "publish";
        try {
          await saveGame(intent);
        } catch {
          /* message already set */
        }
      });

      $("save-draft").addEventListener("click", async () => {
        try {
          await saveGame("draft");
        } catch {
          /* message already set */
        }
      });

      $("save-changes").addEventListener("click", async () => {
        try {
          await saveGame("preserve");
        } catch {
          /* message already set */
        }
      });

      $("disable-game").addEventListener("click", async () => {
        try {
          await saveGame("disable");
        } catch {
          /* message already set */
        }
      });

      $("unsaved-draft").addEventListener("click", async () => {
        try {
          await saveGame("draft");
        } catch {
          /* message already set */
        }
      });

      $("unsaved-discard").addEventListener("click", () => forceCloseDrawer());

      $("generate-codes").addEventListener("click", async () => {
        try {
          const expiresValue = $("code-expires").value;
          const created = await api("/api/admin/activation-codes", {
            method: "POST",
            body: JSON.stringify({
              count: Number($("code-count").value),
              maxUses: Number($("code-uses").value),
              assignedName: ($("code-assigned-name").value || "").trim(),
              expiresAt: expiresValue ? new Date(expiresValue).toISOString() : null
            })
          });
          setMessage("code-message", "Created: " + created.map((item) => item.code).join(", "), true);
          $("code-assigned-name").value = "";
          await loadDashboard();
        } catch (error) {
          setMessage("code-message", error.message);
        }
      });

      if (state.token) {
        showAdmin(true);
        loadDashboard().catch(() => showAdmin(false));
      }
    </script>
  </body>
</html>`;
}
