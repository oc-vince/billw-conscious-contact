/* Shared press block editor.
 *
 * Loaded by both the split-panel dashboard and the full-page press
 * editor. One copy, so the two can never drift apart — a block type
 * added here appears in both, and so does a fix.
 *
 * Nothing here trusts the browser for security. Every value is cleaned
 * again server-side by sanitise.mts before it reaches the database;
 * this file is about the editing experience, not about safety.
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
    setTimeout(function () { t.remove(); }, 2400);
  }

  /** POST one image to the admin upload endpoint. */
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

  var NAMES = {
    heading: 'Heading', richtext: 'Text', image: 'Image',
    cta: 'Button', quote: 'Pull quote', divider: 'Divider', video: 'Video'
  };

  function bodyHtml(type, v) {
    v = v || {};
    if (type === 'heading') {
      return '<div class="blk-row">' +
        '<input class="in b-text" type="text" value="' + esc(v.text) + '" placeholder="Heading text" aria-label="Heading text">' +
        '<select class="in b-level" aria-label="Heading size">' +
          '<option value="2"' + (Number(v.level) === 3 ? '' : ' selected') + '>Large (H2)</option>' +
          '<option value="3"' + (Number(v.level) === 3 ? ' selected' : '') + '>Small (H3)</option>' +
        '</select></div>';
    }
    if (type === 'richtext') {
      var box = d.createElement('div');
      box.className = 'blk-rt b-html';
      box.setAttribute('contenteditable', 'true');
      box.setAttribute('role', 'textbox');
      box.setAttribute('aria-multiline', 'true');
      // Already cleaned by the server through the same allowlist before
      // it was stored, so this is the markup we ourselves produced.
      box.innerHTML = v.html || '';
      return box.outerHTML;
    }
    if (type === 'image') {
      return '<input type="hidden" class="b-src" value="' + esc(v.src) + '">' +
        '<img class="blk-thumb b-thumb" alt=""' + (v.src ? ' src="' + esc(v.src) + '"' : ' hidden') + '>' +
        '<div class="blk-tools">' +
          '<button class="btn b-pick" type="button">' + (v.src ? 'Replace image' : 'Choose an image') + '</button>' +
          '<button class="btn dgr b-clear" type="button"' + (v.src ? '' : ' hidden') + '>Remove</button>' +
          '<span class="hint b-status"></span>' +
        '</div>' +
        '<input class="in b-alt" type="text" value="' + esc(v.alt) + '" placeholder="Describe the image (for screen readers)" aria-label="Image description">' +
        '<input class="in b-caption" type="text" value="' + esc(v.caption) + '" placeholder="Caption — optional" aria-label="Caption">';
    }
    if (type === 'cta') {
      return '<div class="blk-row">' +
          '<input class="in b-label" type="text" value="' + esc(v.label) + '" placeholder="Button label" aria-label="Button label">' +
          '<select class="in b-style" aria-label="Button style">' +
            '<option value="primary"' + (v.style === 'secondary' ? '' : ' selected') + '>Gold</option>' +
            '<option value="secondary"' + (v.style === 'secondary' ? ' selected' : '') + '>Outlined</option>' +
          '</select></div>' +
        '<input class="in b-url" type="text" value="' + esc(v.url) + '" placeholder="https://… or /purchase" aria-label="Button address">';
    }
    if (type === 'quote') {
      return '<textarea class="in b-text" rows="2" placeholder="The quote" aria-label="Quote">' + esc(v.text) + '</textarea>' +
        '<input class="in b-attr" type="text" value="' + esc(v.attribution) + '" placeholder="Who said it — optional" aria-label="Attribution">';
    }
    if (type === 'video') {
      var url = v.provider === 'youtube' ? 'https://www.youtube.com/watch?v=' + (v.videoId || '')
              : v.provider === 'vimeo' ? 'https://vimeo.com/' + (v.videoId || '') : '';
      return '<input class="in b-url" type="text" value="' + esc(url) + '" placeholder="Paste a YouTube or Vimeo address" aria-label="Video address">' +
        '<input class="in b-title" type="text" value="' + esc(v.title) + '" placeholder="Video title — optional" aria-label="Video title">';
    }
    return '<div class="blk-divider"></div>';
  }

  function makeBlock(type, v) {
    var el = d.createElement('div');
    el.className = 'blk';
    el.setAttribute('data-type', type);
    el.innerHTML =
      '<div class="blk-head">' +
        '<span class="blk-grip" title="Drag to move" aria-hidden="true">&#x2630;</span>' +
        '<span class="blk-kind">' + esc(NAMES[type] || type) + '</span>' +
        '<span class="spacer"></span>' +
        '<button class="blk-btn" type="button" data-act="up" aria-label="Move up">&#8593;</button>' +
        '<button class="blk-btn" type="button" data-act="down" aria-label="Move down">&#8595;</button>' +
        '<button class="blk-btn blk-x" type="button" data-act="del" aria-label="Remove block">&times;</button>' +
      '</div>' +
      '<div class="blk-body">' + bodyHtml(type, v) + '</div>';
    return el;
  }

  /**
   * Wire up one editor.
   *
   *   opts.mount    element the blocks live in
   *   opts.addBar   element holding the [data-add] buttons
   *   opts.toolbar  element holding the [data-cmd] buttons
   *   opts.picker   a hidden <input type="file"> owned solely by this
   *                 editor — a page that also uploads a featured image
   *                 needs its own, or the two change handlers race and
   *                 one of them clears the file list before the other
   *                 has read it
   *
   * Returns { render(list), read(), focusFirst() }.
   *
   * State lives in the DOM, not in a parallel array: reordering is then
   * just moving an element, and nothing can fall out of sync with what
   * the editor is looking at. read() walks the DOM in document order,
   * which is the order on the published page.
   */
  function create(opts) {
    var mount = opts.mount, picker = opts.picker;
    var pendingBlock = null;   // which image block is waiting on the file picker
    var lastRt = null;         // the text block the toolbar acts on

    function add(type, v) {
      var el = makeBlock(type, v || {});
      mount.appendChild(el);
      return el;
    }

    if (opts.addBar) {
      opts.addBar.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-add]');
        if (!b) return;
        var el = add(b.getAttribute('data-add'), {});
        var first = el.querySelector('input:not([type=hidden]),textarea,[contenteditable]');
        if (first) first.focus();
      });
    }

    mount.addEventListener('click', function (ev) {
      var btn = ev.target.closest('.blk-btn');
      if (btn) {
        var blk = btn.closest('.blk'), act = btn.getAttribute('data-act');
        if (act === 'del') blk.remove();
        else if (act === 'up' && blk.previousElementSibling) blk.parentNode.insertBefore(blk, blk.previousElementSibling);
        else if (act === 'down' && blk.nextElementSibling) blk.parentNode.insertBefore(blk.nextElementSibling, blk);
        return;
      }
      var pick = ev.target.closest('.b-pick');
      if (pick) { pendingBlock = pick.closest('.blk'); picker.click(); return; }

      var clear = ev.target.closest('.b-clear');
      if (clear) {
        // Detaches the image from the block. The file stays in storage —
        // another entry may use it, and a mis-click should destroy nothing.
        var blk2 = clear.closest('.blk');
        blk2.querySelector('.b-src').value = '';
        var img = blk2.querySelector('.b-thumb');
        img.removeAttribute('src'); img.hidden = true;
        blk2.querySelector('.b-pick').textContent = 'Choose an image';
        clear.hidden = true;
        blk2.querySelector('.b-status').textContent = '';
      }
    });

    // Drag to reorder. A card becomes draggable only while its grip is
    // held, so text inside the fields can still be selected normally.
    var dragging = null;
    mount.addEventListener('mousedown', function (ev) {
      var g = ev.target.closest('.blk-grip');
      if (g) g.closest('.blk').setAttribute('draggable', 'true');
    });
    mount.addEventListener('mouseup', function () {
      mount.querySelectorAll('.blk[draggable]').forEach(function (b) { b.removeAttribute('draggable'); });
    });
    mount.addEventListener('dragstart', function (ev) {
      var blk = ev.target.closest('.blk');
      if (!blk) return;
      dragging = blk;
      blk.classList.add('drag');
      try { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', ''); } catch (e) {}
    });
    mount.addEventListener('dragover', function (ev) {
      if (!dragging) return;
      ev.preventDefault();
      var over = ev.target.closest('.blk');
      if (!over || over === dragging) return;
      var r = over.getBoundingClientRect();
      over.parentNode.insertBefore(dragging, ev.clientY < r.top + r.height / 2 ? over : over.nextSibling);
    });
    mount.addEventListener('dragend', function () {
      if (dragging) { dragging.classList.remove('drag'); dragging.removeAttribute('draggable'); }
      dragging = null;
    });

    // The toolbar acts on whichever text block was last focused. Clicking
    // a toolbar button moves focus off it, so the target is remembered on
    // focusin rather than read at click time.
    mount.addEventListener('focusin', function (ev) {
      var rt = ev.target.closest('.blk-rt');
      if (rt) lastRt = rt;
    });

    if (opts.toolbar) {
      opts.toolbar.addEventListener('click', function (ev) {
        var b = ev.target.closest('button[data-cmd]');
        if (!b) return;
        if (!lastRt || !lastRt.isConnected) { toast('Click inside a text block first.'); return; }
        lastRt.focus();
        var cmd = b.getAttribute('data-cmd');
        try {
          if (cmd === 'createLink') {
            var sel = String(w.getSelection() || '');
            if (!sel) { toast('Select some words first.'); return; }
            var href = w.prompt('Link address', 'https://');
            if (href) d.execCommand('createLink', false, href);
          } else {
            d.execCommand(cmd, false, null);
          }
        } catch (err) {}
      });
    }

    // Paste as plain text. Word and web pages carry styling and markup
    // the allowlist would strip anyway; dropping it here means the editor
    // sees on screen what will actually be published.
    mount.addEventListener('paste', function (ev) {
      var rt = ev.target.closest('.blk-rt');
      if (!rt) return;
      var text = (ev.clipboardData || w.clipboardData).getData('text/plain');
      ev.preventDefault();
      d.execCommand('insertText', false, text);
    });

    if (picker) {
      picker.addEventListener('change', function () {
        var file = this.files && this.files[0];
        this.value = '';                       // same file twice still fires
        if (!file || !pendingBlock) return;
        var blk = pendingBlock; pendingBlock = null;
        var status = blk.querySelector('.b-status');
        status.textContent = 'Uploading…';
        uploadImage(file).then(function (b) {
          if (!b) return;
          blk.querySelector('.b-src').value = b.url;
          var img = blk.querySelector('.b-thumb');
          img.src = b.url; img.hidden = false;
          blk.querySelector('.b-pick').textContent = 'Replace image';
          blk.querySelector('.b-clear').hidden = false;
          status.textContent = 'Uploaded';
        }).catch(function (e) {
          status.textContent = '';
          toast(e.message || 'Upload failed.');
        });
      });
    }

    return {
      render: function (list) {
        mount.innerHTML = '';
        (list || []).forEach(function (b) {
          if (b && b.type) mount.appendChild(makeBlock(String(b.type), b));
        });
      },
      add: add,
      read: function () {
        var out = [];
        mount.querySelectorAll('.blk').forEach(function (el) {
          var t = el.getAttribute('data-type');
          var q = function (s) { return el.querySelector(s); };
          if (t === 'heading') out.push({ type: 'heading', text: q('.b-text').value, level: Number(q('.b-level').value) });
          else if (t === 'richtext') out.push({ type: 'richtext', html: q('.b-html').innerHTML });
          else if (t === 'image') out.push({ type: 'image', src: q('.b-src').value, alt: q('.b-alt').value, caption: q('.b-caption').value });
          else if (t === 'cta') out.push({ type: 'cta', label: q('.b-label').value, url: q('.b-url').value, style: q('.b-style').value });
          else if (t === 'quote') out.push({ type: 'quote', text: q('.b-text').value, attribution: q('.b-attr').value });
          else if (t === 'video') out.push({ type: 'video', url: q('.b-url').value, title: q('.b-title').value });
          else if (t === 'divider') out.push({ type: 'divider' });
        });
        return out;
      }
    };
  }

  function slugify(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  }

  w.BWCC = { esc: esc, toast: toast, uploadImage: uploadImage, slugify: slugify, blocks: { create: create } };
})(window, document);
