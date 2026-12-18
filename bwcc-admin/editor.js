/* Classic WYSIWYG editor for press articles.
 *
 * One continuous typing area with a toolbar, the way the classic
 * WordPress editor works. Shared by the full-page press editor and the
 * dashboard's side panel, so the two can never drift apart.
 *
 * ─── WHY execCommand ───────────────────────────────────────────────
 * It is deprecated and nobody loves it, but it is implemented
 * everywhere, it maintains the undo stack correctly, and the
 * alternative is writing a selection-and-range engine from scratch.
 * For a two-person CMS that is the wrong place to spend the risk.
 *
 * Where execCommand does the wrong thing we do it ourselves:
 *
 *   • Alignment. The browsers emit `style="text-align:…"`, and the
 *     server strips every style attribute, so alignment would vanish on
 *     save with no warning. Instead we toggle our own allowlisted
 *     class on the block.
 *   • Video. We insert a placeholder carrying a provider and an ID, not
 *     an <iframe>. The public renderer builds the iframe from two fixed
 *     templates, so pasted markup can never reach a page.
 *
 * Nothing here is a security boundary. Every value is cleaned again by
 * sanitise.mts before it reaches the database.
 */
(function (w, d) {
  'use strict';

  function esc(s) {
    var el = d.createElement('div');
    el.textContent = s == null ? '' : s;
    return el.innerHTML;
  }

  function toast(msg) {
    var old = d.querySelector('.toast');
    if (old) old.remove();
    var t = d.createElement('div');
    t.className = 'toast';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    d.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2600);
  }

  function uploadImage(file) {
    var fd = new FormData();
    fd.append('file', file);
    return fetch('/api/admin/upload', { method: 'POST', body: fd }).then(function (r) {
      if (r.status === 401) { w.location.replace('/bwcc-admin'); return null; }
      return r.json().then(function (b) {
        if (!r.ok || !b.url) throw new Error(b.error || 'Upload failed.');
        return b;
      });
    });
  }

  function slugify(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  }

  /** Recognise a YouTube or Vimeo address. Mirrors parseVideoRef on the server. */
  function parseVideo(raw) {
    var s = String(raw || '').trim();
    if (!s) return null;
    var yt = s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/i)
          || s.match(/^([A-Za-z0-9_-]{11})$/);
    if (yt) return { provider: 'youtube', videoId: yt[1] };
    var vm = s.match(/vimeo\.com\/(?:video\/)?(\d{6,12})/i) || s.match(/^(\d{6,12})$/);
    if (vm) return { provider: 'vimeo', videoId: vm[1] };
    return null;
  }

  var ALIGN = ['align-left', 'align-center', 'align-right'];

  /**
   * Wire up one editor.
   *
   *   opts.area     the contenteditable element
   *   opts.toolbar  element holding the [data-cmd] buttons
   *   opts.picker   a hidden <input type="file"> owned solely by this
   *                 editor — a page that also uploads a featured image
   *                 needs its own, or the two change handlers race and
   *                 one clears the file list before the other reads it
   *   opts.onChange called whenever the content changes
   *
   * Returns { get(), set(html), focus() }.
   */
  function create(opts) {
    var area = opts.area, picker = opts.picker;
    var changed = opts.onChange || function () {};
    // Where the caret was before a toolbar click moved focus away.
    var saved = null;

    function remember() {
      var sel = w.getSelection();
      if (sel && sel.rangeCount && area.contains(sel.anchorNode)) saved = sel.getRangeAt(0);
    }
    function restore() {
      area.focus();
      if (!saved) return;
      var sel = w.getSelection();
      sel.removeAllRanges();
      sel.addRange(saved);
    }
    area.addEventListener('keyup', remember);
    area.addEventListener('mouseup', remember);
    area.addEventListener('focus', remember);

    /** The block element the caret sits in. */
    function currentBlock() {
      var sel = w.getSelection();
      if (!sel || !sel.rangeCount) return null;
      var n = sel.getRangeAt(0).startContainer;
      if (n.nodeType === 3) n = n.parentNode;
      while (n && n !== area && !/^(P|H2|H3|H4|LI|BLOCKQUOTE|DIV|FIGURE)$/.test(n.nodeName)) n = n.parentNode;
      return n === area ? null : n;
    }

    /** Drop `html` in at the caret. */
    function insert(html) {
      restore();
      d.execCommand('insertHTML', false, html);
      changed();
    }

    function setAlign(which) {
      var block = currentBlock();
      if (!block) { toast('Put the cursor in a paragraph first.'); return; }
      ALIGN.forEach(function (c) { block.classList.remove(c); });
      if (which !== 'align-left') block.classList.add(which);
      changed();
    }

    /* ── toolbar ────────────────────────────────────────────── */
    if (opts.toolbar) {
      // mousedown, not click: the caret must be captured before the
      // button takes focus and the selection collapses.
      opts.toolbar.addEventListener('mousedown', function (ev) {
        if (ev.target.closest('button,select')) remember();
      });

      opts.toolbar.addEventListener('click', function (ev) {
        var b = ev.target.closest('button[data-cmd]');
        if (!b) return;
        ev.preventDefault();
        var cmd = b.getAttribute('data-cmd');
        restore();

        try {
          if (cmd.indexOf('align-') === 0) { setAlign(cmd); return; }

          if (cmd === 'createLink') {
            var sel = String(w.getSelection() || '');
            if (!sel) { toast('Select the words you want to link first.'); return; }
            var href = w.prompt('Link address', 'https://');
            if (href) { d.execCommand('createLink', false, href); changed(); }
            return;
          }

          if (cmd === 'image') { picker.click(); return; }

          if (cmd === 'video') {
            var url = w.prompt('Paste a YouTube or Vimeo address');
            if (!url) return;
            var v = parseVideo(url);
            if (!v) { toast('That doesn\u2019t look like a YouTube or Vimeo address.'); return; }
            var title = w.prompt('Video title — optional', '') || '';
            insert(
              '<div class="press-video" data-provider="' + v.provider + '" data-video="' + esc(v.videoId) +
              '" data-title="' + esc(title) + '">\u25B6 ' +
              (v.provider === 'youtube' ? 'YouTube' : 'Vimeo') + ' video' + (title ? ' — ' + esc(title) : '') +
              '</div><p><br></p>'
            );
            return;
          }

          if (cmd === 'cta') {
            var label = w.prompt('Button label', 'Buy the book');
            if (!label) return;
            var to = w.prompt('Where should it go?', 'https://billwconsciouscontact.com/purchase');
            if (!to) return;
            var gold = w.confirm('OK for a gold button, Cancel for an outlined one.');
            insert(
              '<div class="press-cta-block"><a class="btn ' + (gold ? 'btn-primary' : 'btn-outline') +
              '" href="' + esc(to) + '">' + esc(label) + '</a></div><p><br></p>'
            );
            return;
          }

          if (cmd === 'divider') { insert('<hr><p><br></p>'); return; }

          if (cmd === 'formatBlock') {
            d.execCommand('formatBlock', false, b.getAttribute('data-value'));
            changed();
            return;
          }

          d.execCommand(cmd, false, null);
          changed();
        } catch (err) {
          toast('That didn\u2019t work. Try again.');
        }
      });
    }

    /* ── image upload ───────────────────────────────────────── */
    if (picker) {
      picker.addEventListener('change', function () {
        var file = this.files && this.files[0];
        this.value = '';                 // same file twice still fires
        if (!file) return;
        toast('Uploading…');
        uploadImage(file).then(function (b) {
          if (!b) return;
          var alt = w.prompt('Describe the image, for screen readers', '') || '';
          var caption = w.prompt('Caption — optional', '') || '';
          insert(
            '<img class="press-img" src="' + esc(b.url) + '" alt="' + esc(alt) + '">' +
            (caption ? '<div class="press-img-caption">' + esc(caption) + '</div>' : '') +
            '<p><br></p>'
          );
          toast('Image added');
        }).catch(function (e) { toast(e.message || 'Upload failed.'); });
      });
    }

    /* ── paste ──────────────────────────────────────────────── */
    // Plain text, split into paragraphs on blank lines. Word and web
    // pages carry markup and styling the server strips anyway, so
    // pasting it would show formatting in the editor that silently
    // disappears on save. Predictable beats convenient here.
    area.addEventListener('paste', function (ev) {
      var text = (ev.clipboardData || w.clipboardData).getData('text/plain');
      if (!text) return;
      ev.preventDefault();
      var paras = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
      if (paras.length === 1) {
        d.execCommand('insertText', false, text);
      } else {
        insert(paras.map(function (p) {
          return '<p>' + esc(p.trim()).replace(/\n/g, '<br>') + '</p>';
        }).join(''));
      }
      changed();
    });

    area.addEventListener('input', function () { changed(); });

    // Enter makes a new paragraph rather than a <div>, which is what the
    // allowlist and the published styling both expect.
    try { d.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) {}
    // Keep the browsers off inline styles: they are stripped on save.
    try { d.execCommand('styleWithCSS', false, false); } catch (e) {}

    return {
      get: function () { return area.innerHTML; },
      set: function (html) {
        area.innerHTML = html || '<p><br></p>';
        saved = null;
      },
      focus: function () { area.focus(); }
    };
  }

  w.BWCC = {
    esc: esc, toast: toast, uploadImage: uploadImage,
    slugify: slugify, parseVideo: parseVideo,
    editor: { create: create }
  };
})(window, document);
