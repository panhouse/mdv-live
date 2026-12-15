/**
 * MDV - WebSocket Manager
 * Pure move from app.js (Stage 3c). Logic is unchanged except for the
 * mechanical forward-reference wiring described below.
 *
 * Forward-reference pattern (see modules/theme.js for the original
 * rationale): handleFileUpdate() calls into ContentRenderer,
 * InlineNotesPanel and PresenterView, and connect()'s onopen calls
 * refreshCurrentTab() — all four still live in the app.js monolith
 * (the Marp cluster is Stage 3d; refreshCurrentTab is a bootstrap-level
 * helper). Rather than import app.js (a cycle) or reach for a global,
 * this module exposes setters that app.js calls once at bootstrap,
 * before the socket connects or any file event can arrive.
 * ContentRenderer/InlineNotesPanel/PresenterView are stored by object
 * reference, so later mutations on them (e.g. InlineNotesPanel.editing
 * toggling during a note edit) are visible here without re-wiring.
 * FileTreeManager, unlike those three, is already an extracted module by
 * this stage, so scheduleRefresh() is a direct import — no DI needed.
 *
 * Stage 3f (SSOT polish, behavior-preserving): handleFileUpdate()'s
 * field-by-field tab.{content,raw,isMarp,css,notes,...} reassignment now
 * goes through the shared modules/renderedFile.js applyRenderedFile()
 * helper instead of its own truthy guards — see that module's docstring
 * for the full field/guard table and why folding the `if (tab.isMarp)`
 * block into one call is behavior-preserving.
 *
 * 0.6.4 (diff review): a fourth forward reference, same pattern as the
 * three above — modules/diffReview.js needs to re-run its baseline-diff
 * check whenever a live file_update actually repaints the content pane
 * (so the change-count bar / highlights stay live for the active tab),
 * but it has no reason to depend on WebSocketManager any other way. Rather
 * than import it directly (this module has no other need of it, and
 * diffReview.js has no need of this module either — an import here would
 * exist solely for this one call), app.js wires it via setOnFileRendered()
 * once at bootstrap. Only called on the two branches that actually replace
 * elements.content's markup (renderMarp / render) — NOT on the early
 * returns above them (image reload, no-content, or the "deferred render
 * while mid-edit of inline notes" branch, none of which touch the DOM
 * diffReview.js reads data-source-line out of).
 *
 * 0.6.5 (unread tree badges): a fifth forward reference, same setter
 * pattern — the new `files_changed` message type (docs/ARCHITECTURE.md
 * §2.2) has nothing to do with the active tab/content pane at all, so it
 * is dispatched straight to modules/unreadBadges.js via
 * setUnreadBadgesManager() rather than growing this module's own state.
 * Unlike file_update, files_changed is broadcast to every client
 * regardless of `watch` — no `state.activeTabIndex >= 0` gate on this
 * branch.
 */
import { state } from './state.js';
import { jumpToHeading } from './headingJump.js';
import { PresentView } from './presentView.js';
import { elements } from './dom.js';
import { saveScrollPosition, restoreScrollPosition } from './utils.js';
import { FileTreeManager } from './fileTree.js';
import { applyRenderedFile } from './renderedFile.js';
import { PdfStyleManager } from './pdfStyle.js';
import { createServerIdentity, SERVER_CHANGED_TEXT } from '../lib/serverIdentity.js';
import { stopRequests, setServerId, whenServerChanged } from '../lib/apiClient.js';

export const WebSocketManager = {
    _contentRenderer: null,
    _inlineNotesPanel: null,
    _presenterView: null,
    _refreshCurrentTab: null,
    _onFileRendered: null,
    _unreadBadgesManager: null,
    // 0.6.33: which server this window shows (lib/serverIdentity.js).
    // `verified` = the open socket's server is the one this window learned
    // first; nothing is re-read before that. `stopped` = another folder's
    // server took the port: the window keeps what it shows and loads nothing.
    _identity: createServerIdentity(),
    verified: false,
    stopped: false,

    /** The id /api/info gave when the page loaded (the server the first files came from). */
    learnServer(id) {
        this._identity.learn(id);
        // 0.6.41: every write names it; a write refused as another
        // server's (409 SERVER_CHANGED) stops this window like the socket would
        setServerId(id);
        whenServerChanged(() => { if (!this.stopped) this._stop(); });
    },

    /** May the window re-read its file now? (refreshCurrentTab — focus, reconnect, show) */
    canRefresh() {
        return this.verified && !this.stopped;
    },

    _stop() {
        this.stopped = true;
        this.verified = false;
        // 0.6.41: nothing more is asked of that server — no ⌘E autosave
        // over its file of the same name, no file from the sidebar.
        stopRequests(SERVER_CHANGED_TEXT);
        if (state.ws) {
            state.ws.onclose = null;
            state.ws.close();
        }
        elements.statusDot.classList.add('disconnected');
        elements.statusText.textContent = SERVER_CHANGED_TEXT;
        if (!document.getElementById('serverChangedNotice')) {
            const notice = document.createElement('div');
            notice.id = 'serverChangedNotice';
            notice.className = 'server-changed-notice';
            notice.setAttribute('role', 'alert');
            notice.textContent = SERVER_CHANGED_TEXT;
            document.body.appendChild(notice);
        }
    },

    // Called once from app.js at bootstrap to wire the forward references
    // into managers/functions that still live in the app.js monolith.
    setContentRenderer(renderer) {
        this._contentRenderer = renderer;
    },

    setInlineNotesPanel(panel) {
        this._inlineNotesPanel = panel;
    },

    setPresenterView(presenterView) {
        this._presenterView = presenterView;
    },

    setRefreshCurrentTab(fn) {
        this._refreshCurrentTab = fn;
    },

    // 0.6.4: post-render seam for modules/diffReview.js — see this
    // module's docstring above.
    setOnFileRendered(fn) {
        this._onFileRendered = fn;
    },

    // 0.6.5: files_changed dispatch seam for modules/unreadBadges.js — see
    // this module's docstring above.
    setUnreadBadgesManager(manager) {
        this._unreadBadgesManager = manager;
    },

    // 0.6.18: this window was just focused / made visible — it becomes the
    // window `mdv show --open` uses (called from app.js's focus handlers).
    markActive() {
        this.send({ type: 'active' });
    },

    connect() {
        if (this.stopped) return;
        const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        state.ws = new WebSocket(`${protocol}//${location.host}/ws`);

        state.ws.onopen = () => {
            elements.statusDot.classList.remove('disconnected');
            elements.statusText.textContent = 'Connected';
            // 0.6.33: the rest waits for the server's id ({type:'server'})
        };

        // After the server said who it is (and it is the one this window
        // learned first): announce, watch, re-read.
        const onVerified = async () => {
            this.verified = true;
            // 0.6.18: announce as a main viewer window so `mdv show --open`
            // (POST /api/show) can reach it. The server sends a show to the
            // ONE most recently active viewer — see markActive().
            // 0.6.19: only a present window (?view=present) takes shows — an
            // ordinary window has the file list and other tabs on it.
            state.ws.send(JSON.stringify({ type: 'hello', role: 'viewer', present: PresentView.on }));
            if (state.activeTabIndex >= 0) {
                this.watchFile(state.tabs[state.activeTabIndex].path);
                // 再接続時に最新データを取得
                await this._refreshCurrentTab();
            }
        };

        state.ws.onmessage = async (event) => {
            if (this.stopped) return;
            const data = JSON.parse(event.data);
            if (data.type === 'server') {
                if (this._identity.learn(data.id) === 'changed') this._stop();
                else await onVerified();
                return;
            }
            if (!this.verified) return;
            if (data.type === 'file_update' && state.activeTabIndex >= 0) {
                this.handleFileUpdate(data);
            } else if (data.type === 'tree_update') {
                // Coalesce bursts: bulk FS ops (git checkout, npm install)
                // emit hundreds of tree_update frames. Schedule a single
                // refresh instead of refreshing once per frame.
                FileTreeManager.scheduleRefresh();
            } else if (data.type === 'show' && typeof data.path === 'string') {
                // `mdv show <file> [--heading] --open` (src/api/show.js):
                // open the file as a tab in THIS window, scroll to the
                // heading, and say whether it worked — the CLI reports
                // "shown" only on this answer.
                let reply;
                try {
                    await FileTreeManager.expandToPath(data.path);
                    await window.MDV.openFile(data.path);
                    // 0.6.19: re-read it — a tab opened earlier may hold an
                    // older version, and "shown" must mean the current one.
                    await this._refreshCurrentTab();
                    const tab = state.tabs[state.activeTabIndex];
                    if (!tab || tab.path !== data.path) {
                        reply = { ok: false, code: 'SHOW_TIMEOUT', error: 'the file did not open' };
                    } else if (data.heading && !(await jumpToHeading(data.heading, data.slide, data.headingIndex))) {
                        reply = { ok: false, code: 'HEADING_NOT_FOUND', error: `heading not on screen: ${data.heading}` };
                    } else {
                        reply = { ok: true };
                    }
                } catch (e) {
                    reply = { ok: false, code: 'SHOW_TIMEOUT', error: String(e && e.message || e) };
                }
                this.send({ type: 'show_result', requestId: data.requestId, ...reply });
            } else if (data.type === 'doc_style') {
                // 0.6.29 (src/styleWatcher.js): this file's style changed
                // (`mdv style`, its CSS edited) — swap the CSS only; the
                // document is not redrawn, so the scroll position stays.
                const tab = state.tabs[state.activeTabIndex];
                if (tab && tab.path === data.path) {
                    // 0.7.3: a Marp deck's slide style is part of its
                    // rendered CSS (src/rendering/index.js) — re-read it
                    if (tab.isMarp) await this._refreshCurrentTab();
                    else state.docStyleReady = PdfStyleManager.syncDocStyle(tab);
                }
            } else if (data.type === 'files_changed') {
                // Broadcast to every client (no watch/active-tab gate,
                // unlike file_update above) — see this module's docstring.
                if (this._unreadBadgesManager) {
                    this._unreadBadgesManager.handleFilesChanged(data.items || []);
                }
            }
        };

        state.ws.onclose = () => {
            this.verified = false;
            elements.statusDot.classList.add('disconnected');
            elements.statusText.textContent = 'Disconnected';
            setTimeout(() => this.connect(), 3000);
        };

        state.ws.onerror = () => state.ws.close();
    },

    send(message) {
        if (state.ws && state.ws.readyState === WebSocket.OPEN) {
            state.ws.send(JSON.stringify(message));
        }
    },

    watchFile(path) {
        if (state.ws && state.ws.readyState === WebSocket.OPEN) {
            state.ws.send(JSON.stringify({ type: 'watch', path }));
        }
    },

    handleFileUpdate(data) {
        const tab = state.tabs[state.activeTabIndex];
        // 0.7.4: only the file this tab shows — an update for another file
        // (one just closed or switched away from, still in flight or still
        // watched) was drawn over this tab and could be saved into it.
        if (!tab || data.path !== tab.path) return;

        if (data.fileType === 'image' && data.reload) {
            this._contentRenderer.renderImage(tab.imageUrl, tab.name);
            return;
        }

        // Missing content = malformed/non-text message — but an EMPTY
        // STRING is a legitimate render of a file that was just emptied.
        // The old truthy check froze the pane on the previous content
        // whenever a watched file was cleared (found via codex 0.6.10
        // round-2's whole-document-deletion case).
        if (typeof data.content !== 'string') return;

        // applyRenderedFile() covers content/raw/isMarp here AND the
        // marp-only fields (css/notes/notesMultiplicity/etag/lineEnding/
        // hasBom) applied further below inside `if (tab.isMarp)` — those
        // fields are only ever present in `data` when the file actually is
        // Marp (see renderedFile.js field table), so folding both updates
        // into one call here is behavior-preserving: the per-field guards
        // already no-op exactly where the old `if (tab.isMarp) { ... }`
        // gate did.
        applyRenderedFile(tab, data);

        if (state.isEditMode) {
            if (!state.hasUnsavedChanges && data.raw) {
                const textarea = document.getElementById('editorTextarea');
                if (textarea) {
                    const currentScroll = saveScrollPosition(textarea);
                    textarea.value = data.raw;
                    restoreScrollPosition(textarea, currentScroll);
                }
            }
            return;
        }

        if (tab.isMarp) {
            // css/notes/notesMultiplicity/etag/lineEnding/hasBom were
            // already refreshed by the applyRenderedFile() call above.
            //
            // If the user is mid-edit in the inline notes panel for THIS
            // deck, suppress the re-render so their cursor isn't yanked
            // out of contenteditable mid-keystroke. tab.{notes,etag,…}
            // have already been refreshed above so the next render after
            // blur will show fresh data; the presenter window still gets
            // the broadcast and updates immediately because that path
            // has its own `if (!editing)` guard.
            //
            // We mark a deferred render on the tab so that when the user
            // blurs the editor (handleFocusOut → render hook), the slide
            // SVGs catch up to whatever external edit landed during the
            // edit session. Without this, an external write to the same
            // file leaves the slide pane stale until the next full
            // navigation.
            if (this._inlineNotesPanel.editing
                && this._inlineNotesPanel.editingPath === tab.path) {
                tab.pendingRender = true;
                this._presenterView.broadcastSlides();
                return;
            }

            tab.pendingRender = false;
            this._contentRenderer.renderMarp(data.content, tab.css);
            this._presenterView.broadcastSlides();
        } else {
            const currentScroll = saveScrollPosition(elements.content);
            this._contentRenderer.render(data.content, data.fileType || tab.fileType);
            restoreScrollPosition(elements.content, currentScroll);
        }

        if (this._onFileRendered) this._onFileRendered(tab);
    }
};
