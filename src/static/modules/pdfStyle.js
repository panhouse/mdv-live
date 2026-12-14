/**
 * MDV - PDF Style Preview
 * Pure move from app.js (Stage 3b). No logic changes.
 *
 * Forward-reference pattern: see theme.js for the rationale. Two call
 * sites here (applyFromInputs, clear) need to re-render the active tab via
 * TabManager.renderActive(), which still lives in the app.js monolith at
 * this stage. Wired the same way as ThemeManager via `setRenderActive(fn)`.
 */
import { STORAGE_KEYS } from './constants.js';
import { state } from './state.js';
import { elements } from './dom.js';
import { normalizeUserPath } from './utils.js';
import { MDVApi } from '../lib/apiClient.js';
import { scopeCss } from '../lib/scopeCss.js';
import { PresentView } from './presentView.js';

// Which file the <style id="doc-style-css"> belongs to. 0.6.21: kept in
// memory, not as a data-path attribute — the present window is shown to the
// other side and its DOM must not carry folder names (dogfood 2026-12-14).
const docStyleOwner = new WeakMap();

export const PdfStyleManager = {
    scopedCssId: 'pdf-style-preview-css',
    _renderActive: null,

    // Called once from app.js at bootstrap to wire the forward reference
    // into TabManager.renderActive() (still defined in app.js).
    setRenderActive(fn) {
        this._renderActive = fn;
    },

    init() {
        elements.pdfStylePath.value = state.pdfStylePath;
        elements.pdfOptionsPath.value = state.pdfOptionsPath;
        elements.pdfStyleToggle.addEventListener('click', () => {
            elements.pdfStylePanel.classList.toggle('hidden');
        });
        elements.pdfStyleApply.addEventListener('click', () => this.applyFromInputs());
        elements.pdfStyleClear.addEventListener('click', () => this.clear());
        elements.pdfStylePath.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') this.applyFromInputs();
        });
        elements.pdfOptionsPath.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') this.applyFromInputs();
        });
        this.loadPreviewCss();
    },

    /**
     * mdv.config.json 由来の初期値（/api/info の pdfStyleDefaults、rootDir
     * 相対パス）を適用する。ユーザーがパネルで明示設定した値（localStorage）
     * が既にあればそちらを優先し、何もしない。localStorage には書かない —
     * config を変えれば次回起動時にそのまま追従する。
     * @param {{ css?: string, pdfOptions?: string }} defaults
     */
    applyConfigDefaults(defaults) {
        if (!defaults) return;
        const hasStored = localStorage.getItem(STORAGE_KEYS.PDF_STYLE_PATH) !== null
            || localStorage.getItem(STORAGE_KEYS.PDF_OPTIONS_PATH) !== null;
        if (hasStored) return;

        let changed = false;
        // 0.6.19: mdv.config.json's css is NOT copied into the panel any
        // more — the file's own style (GET /api/doc-style) already applies
        // it, after the style `mdv show/pdf --style` chose. Copied here it
        // counted as a typed panel value and beat --style on screen.
        if (defaults.pdfOptions && !state.pdfOptionsPath) {
            state.pdfOptionsPath = normalizeUserPath(defaults.pdfOptions);
            elements.pdfOptionsPath.value = state.pdfOptionsPath;
            changed = true;
        }
        if (changed) {
            this.loadPreviewCss();
            if (this._renderActive) this._renderActive();
        }
    },

    // PDF dispatch 切替: PDF options JSON が指定されている時だけサーバー
    // md-to-pdf を使う。CSS のみ (or 何もなし) の場合は印刷ダイアログ経由
    // で OS のページ設定を活かしつつ、preview に当たっている CSS が
    // そのまま print engine に渡って styled PDF が出る。
    // ---- 0.6.18: the file's own style (GET /api/doc-style) -------------
    // Same rule as `mdv pdf` (src/styles/autoStyle.js): the style an agent
    // chose with `mdv show/pdf --style` (remembered in front matter), else
    // mdv.config.json, else built-in. The Style panel, when set, wins.
    docStyleId: 'doc-style-css',
    docStyle: null, // {source, name} of the active file, or null

    /**
     * A CSS the person typed into the Style panel (it then wins over the
     * file's own style). 0.6.19: never in the present window — a value left
     * in this browser must not replace the style chosen for the document.
     */
    hasPanelStyle() {
        return !PresentView.on && !!normalizeUserPath(state.pdfStylePath);
    },

    async syncDocStyle(tab) {
        const old = document.getElementById(this.docStyleId);
        // 0.6.20: another file's CSS comes off BEFORE this file's is fetched
        // — while it loads (or if it never does) the new document must not
        // wear the previous one (A社's `h1::before` on B社's page).
        if (old && (!tab || docStyleOwner.get(old) !== tab.path)) old.remove();
        if (!tab || tab.fileType !== 'markdown' || tab.isMarp || this.hasPanelStyle()) {
            if (old) old.remove();
            this.docStyle = null;
            return;
        }
        let data;
        try {
            const res = await fetch('/api/doc-style?path=' + encodeURIComponent(tab.path));
            data = await res.json();
        } catch (e) {
            console.error('doc style error:', e);
            return;
        }
        if (state.tabs[state.activeTabIndex] !== tab) return; // switched meanwhile
        const current = document.getElementById(this.docStyleId);
        if (!data.ok) {
            if (current) current.remove();
            this.docStyle = { source: data.code === 'STYLE_UNDECIDED' ? 'undecided' : 'error', name: null };
            if (data.code === 'STYLE_NOT_FOUND') {
                // 0.6.19: never a path on screen (the CLI's JSON has details)
                elements.statusText.textContent = 'Style not found';
                setTimeout(() => { elements.statusText.textContent = 'Connected'; }, 4500);
            }
            return;
        }
        this.docStyle = { source: data.source, name: data.name };
        if (!data.cssText) {
            if (current) current.remove();
            return;
        }
        // 0.6.19: compare the CSS itself — two styles with the same name
        // and length (A/report.css, B/report.css) are different styles.
        const scoped = this.scopeCss(data.cssText);
        if (current && current.textContent === scoped) return; // unchanged: no flicker
        const style = document.createElement('style');
        style.id = this.docStyleId;
        style.dataset.name = data.name || '';
        docStyleOwner.set(style, tab.path);
        style.textContent = scoped;
        if (current) current.replaceWith(style);
        else document.head.appendChild(style);
    },

    /** The print button should ask the server for the file's own style. */
    shouldUseDocStylePdf() {
        // 0.6.19: undecided / error → the ordinary print path (as before
        // 0.6.18), not a server PDF that fails with STYLE_UNDECIDED.
        return !this.hasPanelStyle() && !!this.docStyle
            && !['default', 'undecided', 'error'].includes(this.docStyle.source)
            && this.docStyle.name !== 'default';
    },

    shouldUseServerPdf() {
        return !!normalizeUserPath(state.pdfOptionsPath);
    },

    getExportOptions() {
        return {
            stylePath: normalizeUserPath(state.pdfStylePath),
            pdfOptionsPath: normalizeUserPath(state.pdfOptionsPath)
        };
    },

    async applyFromInputs() {
        state.pdfStylePath = normalizeUserPath(elements.pdfStylePath.value);
        state.pdfOptionsPath = normalizeUserPath(elements.pdfOptionsPath.value);
        elements.pdfStylePath.value = state.pdfStylePath;
        elements.pdfOptionsPath.value = state.pdfOptionsPath;
        localStorage.setItem(STORAGE_KEYS.PDF_STYLE_PATH, state.pdfStylePath);
        localStorage.setItem(STORAGE_KEYS.PDF_OPTIONS_PATH, state.pdfOptionsPath);
        await this.loadPreviewCss();
        if (this._renderActive) this._renderActive();
    },

    clear() {
        state.pdfStylePath = '';
        state.pdfOptionsPath = '';
        elements.pdfStylePath.value = '';
        elements.pdfOptionsPath.value = '';
        localStorage.removeItem(STORAGE_KEYS.PDF_STYLE_PATH);
        localStorage.removeItem(STORAGE_KEYS.PDF_OPTIONS_PATH);
        const oldStyle = document.getElementById(this.scopedCssId);
        if (oldStyle) oldStyle.remove();
        if (this._renderActive) this._renderActive();
        elements.statusText.textContent = 'PDF style cleared';
        setTimeout(() => { elements.statusText.textContent = 'Connected'; }, 1600);
    },

    async loadPreviewCss() {
        const oldStyle = document.getElementById(this.scopedCssId);
        if (oldStyle) oldStyle.remove();
        if (!state.pdfStylePath || PresentView.on) return;

        try {
            const response = await MDVApi.fetchRawCss(state.pdfStylePath);
            if (!response.ok) {
                if (response.status === 404) {
                    throw new Error(`CSS not found: ${state.pdfStylePath}`);
                }
                throw new Error(`CSS load error (HTTP ${response.status}): ${state.pdfStylePath}`);
            }
            const cssText = await response.text();
            const style = document.createElement('style');
            style.id = this.scopedCssId;
            style.textContent = this.scopeCss(cssText);
            document.head.appendChild(style);
            elements.statusText.textContent = 'PDF style applied';
            setTimeout(() => { elements.statusText.textContent = 'Connected'; }, 1600);
        } catch (error) {
            console.error('PDF style preview error:', error);
            // エラー詳細を status に出す (Claude Code 連携時の自己解決を助ける)
            const detail = (error.message || 'unknown error').slice(0, 100);
            elements.statusText.textContent = `Style failed: ${detail}`;
            setTimeout(() => { elements.statusText.textContent = 'Connected'; }, 4500);
        }
    },

    scopeCss(cssText) {
        return scopeCss(cssText);
    }
};
