/* book.kniferx.co: brand pick -> ZIP route check -> option -> hand-off to Google booking.
   Static page: nothing is stored on a server. See README.md for the waitlist plan. */
(function () {
  "use strict";

  var CONFIG = {
    // The working Google appointment page (business account). Google drops URL params.
    bookingUrl: "https://calendar.google.com/calendar/appointments/schedules/AcZssZ1xQvDmAf28rh3KDc3yuyj_DsErPGTf3tzVY7uQPOiMDqD1Jn6IRu_XXEWVNyvfl5Lv8NlLy71c",
    waitlist: {
      // Option A (recommended): a Google Form owned by the business account.
      // Fill in the form's formResponse URL and entry IDs; leave blank to use the email fallback.
      googleFormAction: "",            // e.g. "https://docs.google.com/forms/d/e/<ID>/formResponse"
      fields: { email: "", name: "", zip: "", area: "", brands: "", count: "", reason: "" }, // e.g. "entry.123456"
      // Option B (fallback, works today): opens the visitor's own email app, addressed to the business inbox.
      mailto: "jake@kniferx.co"
    },
    // Visit requests (decision 175d): POST to the Apps Script web app (request_to_close). Blank = email fallback.
    requestUrl: "",
    price: {
      // PRICE TEST (John 12/24, decision 152): $5-a-knife version for the first 2 weeks (to ~1/7); then test "$44 for the visit".
      anyBrand: "Other brands average $5 a blade. I count them, tell you which ones I can fix, and give you the total before I start (some knives just aren't worth repairing).",
      cutcoOnly: "Any Cutco knives are already covered by the Forever Guarantee.",
      cutcoPlus: "Any Cutco knives are already covered by the Forever Guarantee. Other brands average $5 a blade. I count them, tell you which ones I can fix, and give you the total before I start (some knives just aren't worth repairing).",
      farCutco: "Your Cutco guarantee also covers sharpening by mail. Leave your email and we'll send you the steps."
    }
  };

  var R = window.KRX_ROUTE || { areas: {}, blocks: [], zips: {} };
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(window.location.search);

  var state = { brands: [], count: "", zip: "", bucket: "", area: "", areaName: "", dates: [], opt: "me" };

  /* ---------- dates ---------- */
  function todayCentral() {
    var q = params.get("asof");
    if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return q;
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date());
  }
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fmtDay(iso) {
    var p = iso.split("-").map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return DAYS[d.getUTCDay()] + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCDate();
  }
  function fmtBlock(b) {
    return b.start === b.end ? fmtDay(b.start) : fmtDay(b.start) + " and " + fmtDay(b.end);
  }
  function nextBlocks(areaId, today, n) {
    var out = [];
    for (var i = 0; i < R.blocks.length && out.length < n; i++) {
      var b = R.blocks[i];
      if (b.areas.indexOf(areaId) === -1 || b.end < today) continue;
      out.push({ start: b.start < today ? today : b.start, end: b.end });
    }
    return out;
  }

  /* ---------- territory pages + possible dates (12/26, B3) ---------- */
  var T = window.KRX_TERRITORY || "";          // set on /<slug>/ pages
  var SLUGS = window.KRX_SLUGS || {};          // area id -> slug, written by build_territory_pages.py
  function possibleDates(areaId, today) {
    return (R.tentative || []).filter(function (t) {
      return t.areas.indexOf(areaId) !== -1 && (t.alt || t.date) >= today;
    });
  }
  function fmtPossible(t) {
    return fmtDay(t.date) + (t.alt ? " or " + fmtDay(t.alt) : "");
  }
  function territoryUrl(areaId) {
    if (!SLUGS[areaId]) return "";
    var u = (T ? "../" : "") + SLUGS[areaId] + "/";
    var q = [];
    if (state.zip) q.push("zip=" + encodeURIComponent(state.zip));
    var rc = params.get("r") || params.get("code") || params.get("ref");
    if (rc) q.push("r=" + encodeURIComponent(rc));
    return u + (q.length ? "?" + q.join("&") : "");
  }
  function farNote(areaId) {                    // far areas (#175b): the 3-visit line, from route-data.js
    var f = (R.far_areas || {})[areaId];
    return (f && f.note) || "";
  }
  function renderTerritory() {
    var box = $("territory-dates");
    if (!T || !box) return;
    var today = todayCentral();
    var all = nextBlocks(T, today, 12);
    var html = "";
    if (all.length) {
      html += "<p><strong>Next time we're here:</strong> " + esc(fmtBlock(all[0])) + "</p>";
      if (farNote(T)) html += "<p>" + esc(farNote(T)) + "</p>";
    } else {
      html += "<p>We've been through this area this round. Leave your email and we'll tell you when new dates open.</p>";
    }
    html += "<p class=\"hint\">Spots are limited (5 a day). Bookmark this page for new dates.</p>";
    box.innerHTML = html;
  }

  /* ---------- step 1: brands + price ---------- */
  function readBrands() {
    state.brands = Array.prototype.map.call(
      document.querySelectorAll('input[name="brand"]:checked'), function (el) { return el.value; });
    var hasCutco = state.brands.indexOf("Cutco") !== -1;
    var others = state.brands.length - (hasCutco ? 1 : 0);
    var line = "";
    if (state.brands.length) {
      line = hasCutco ? (others ? CONFIG.price.cutcoPlus : CONFIG.price.cutcoOnly) : CONFIG.price.anyBrand;
    }
    var el = $("price");
    el.textContent = line;
    el.hidden = !line;
    // Knife-count range (decision 154): other brands only; hidden when only Cutco is ticked; never shows a dollar total.
    var cw = $("count-wrap");
    if (cw) {
      var showCount = state.brands.length > 0 && others > 0;
      cw.hidden = !showCount;
      $("count-label").textContent = hasCutco ? "About how many of your other-brand knives would you like sharpened?"
                                              : "About how many knives would you like sharpened?";
      if (!showCount) {
        state.count = "";
        document.querySelectorAll('input[name="count"]').forEach(function (r) { r.checked = false; });
      }
    }
    if (state.bucket) renderZip();
    renderSummary();
  }

  /* ---------- step 2: ZIP ---------- */
  function checkZip() {
    var z = $("zip").value.replace(/\D/g, "").slice(0, 5);
    $("zip").value = z;
    state.zip = z;
    if (!/^\d{5}$/.test(z)) {
      state.bucket = "bad";
    } else if (R.zips[z] === "OUTER") {
      state.bucket = "edge";
    } else if (R.zips[z]) {
      state.bucket = "near";
      state.area = R.zips[z];
      state.areaName = R.areas[state.area] || "";
      state.dates = nextBlocks(state.area, todayCentral(), 2);
    } else {
      state.bucket = "far";
    }
    renderZip();
    fillRequestDates();
  }

  function renderZip() {
    var res = $("zip-result");
    var near = state.bucket === "near";
    var hasCutco = state.brands.indexOf("Cutco") !== -1;
    res.className = "result";
    if (state.bucket === "bad") {
      res.textContent = "Please enter a 5-digit ZIP code.";
      res.className = "result warn";
    } else if (near) {
      if (state.dates.length) {
        var html = "<strong>Good news.</strong> We're in " + esc(state.areaName) + " on <strong>" +
          esc(fmtBlock(state.dates[0])) + "</strong>.";
        if (farNote(state.area)) html += " " + esc(farNote(state.area));
        if (state.area !== T && territoryUrl(state.area))
          html += " <a href=\"" + esc(territoryUrl(state.area)) + "\">See every date for " + esc(state.areaName) + "</a> (share that page with neighbors).";
        res.innerHTML = html;
      } else {
        res.innerHTML = "We come to " + esc(state.areaName) +
          " about every 4 weeks. New dates are coming soon.";
      }
      res.className = "result ok";
    } else if (state.bucket === "edge" || state.bucket === "far") {
      res.innerHTML = "<strong>We're not in your area yet.</strong> Leave your email and we'll tell you when we are." +
        (hasCutco ? " " + esc(CONFIG.price.farCutco) : "");
    } else {
      res.textContent = "";
    }
    $("step-options").hidden = !near;
    if (near && !state.dates.length) {
      // No dates on file: only "later" or "book anyway" make sense.
      setOpt(state.opt === "me" || state.opt === "friend" || state.opt === "gift" ? "other" : state.opt);
    }
    renderOption();
  }

  /* ---------- step 3: options ---------- */
  function setOpt(v) {
    state.opt = v;
    var r = document.querySelector('input[name="opt"][value="' + v + '"]');
    if (r) r.checked = true;
  }

  function renderOption() {
    var near = state.bucket === "near";
    var out = state.bucket === "edge" || state.bucket === "far";
    var d = $("opt-detail");
    var when = state.dates[0] ? fmtBlock(state.dates[0]) : "";
    var next = state.dates[1] ? fmtBlock(state.dates[1]) : "";
    var showBook = false, showWait = false, html = "";

    if (out) {
      showWait = true;
      setPurpose("We'll use your email only to tell you when we're coming to your area" +
        (state.brands.indexOf("Cutco") !== -1 ? " and to send the mail-in steps" : "") +
        ". No texts, and we never share it.", "not in area");
    } else if (near) {
      switch (state.opt) {
        case "me":
          showBook = !!when;
          html = when ? "Pick any open time on " + esc(when) + "." : "";
          break;
        case "friend":
          showBook = !!when;
          html = "Ask your friend which day they booked, then pick the open time right after theirs. " +
            "Only a few knives? Under “Who sent you?” write your friend's name and “joining their visit,” " +
            "and we'll work you in during their visit.";
          break;
        case "other":
          showBook = true;
          html = (next ? "We're back in " + esc(state.areaName) + " on " + esc(next) + ". " : "") +
            "You can pick any other open time and we'll call to see if we can make it work, or " +
            '<button type="button" class="linkish" id="go-later">get an email before our next trip</button>.';
          break;
        case "later":
          showWait = true;
          html = "No problem. We'll email you once before our next trip to " + esc(state.areaName) + ".";
          setPurpose("We'll use your email only to tell you before our next trip to " + state.areaName +
            ". No texts, and we never share it.", "later");
          break;
        case "gift":
          showBook = !!when;
          html = "Book it in their name: pick a time when we're in their area and enter their address. " +
            "Under “Who sent you?” write “Gift from” and your name. Use your own phone number, " +
            "so we call you, not them, to set it up.";
          break;
      }
    }
    d.innerHTML = html;
    var gl = $("go-later");
    if (gl) gl.addEventListener("click", function () { setOpt("later"); renderOption(); $("wl-email").focus(); });
    $("step-book").hidden = !showBook;
    $("step-waitlist").hidden = !showWait;
    renderSummary();
  }

  function setPurpose(text, reason) {
    $("waitlist-purpose").textContent = text;
    state.waitReason = reason;
  }

  /* ---------- step 4: summary + hand-off ---------- */
  function codeText() {
    var c = $("code").value.trim();
    if (state.opt === "friend") return (c ? c + ", " : "[friend's name], ") + "joining their visit";
    if (state.opt === "gift") return "Gift from [your name]" + (c ? " (code " + c + ")" : "");
    return c;
  }

  function renderSummary() {
    var list = $("summary-list");
    if (!list) return;
    var items = [];
    var when = state.dates[0] ? fmtBlock(state.dates[0]) : "";
    if (state.opt === "other" || !when) items.push("Pick any open time.");
    else items.push("Pick a time on <strong>" + esc(when) + "</strong>.");
    if (state.brands.length) items.push("Knife brands: <strong>" + esc(state.brands.join(", ")) + "</strong>");
    if (state.count) items.push("About how many knives: <strong>" + esc(state.count) + "</strong>");
    var c = codeText();
    if (c) items.push("Who sent you?: <strong>" + esc(c) + "</strong>");
    items.push("Use the home address where the knives are" + (state.zip ? " (ZIP " + esc(state.zip) + ")" : "") + ".");
    list.innerHTML = items.map(function (t) { return "<li>" + t + "</li>"; }).join("");
  }

  function copyAnswers() {
    var lines = [];
    if (state.brands.length) lines.push("Knife brands: " + state.brands.join(", "));
    if (state.count) lines.push("About how many knives: " + state.count);
    var c = codeText();
    if (c) lines.push("Who sent you?: " + c);
    var text = lines.join("\n") || "Knife brands: ";
    var done = function () { $("copy-status").textContent = "Copied."; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }
  function fallbackCopy(text) {
    var t = document.createElement("textarea");
    t.value = text; t.setAttribute("readonly", ""); t.style.position = "absolute"; t.style.left = "-9999px";
    document.body.appendChild(t); t.select();
    try { document.execCommand("copy"); } catch (e) { /* ignore */ }
    document.body.removeChild(t);
  }

  /* ---------- waitlist ---------- */
  function sendWaitlist() {
    var email = $("wl-email").value.trim();
    var name = $("wl-name").value.trim();
    var st = $("wl-status");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      st.textContent = "Please enter a valid email address.";
      st.className = "result warn";
      $("wl-email").focus();
      return;
    }
    var wl = CONFIG.waitlist;
    var areaLabel = state.bucket === "near" ? state.areaName : (state.bucket === "edge" ? "edge of route" : "outside route");
    if (wl.googleFormAction && wl.fields.email) {
      var fd = new FormData();
      var put = function (k, v) { if (wl.fields[k]) fd.append(wl.fields[k], v); };
      put("email", email); put("name", name); put("zip", state.zip); put("area", areaLabel);
      put("brands", state.brands.join(", ")); put("count", state.count); put("reason", state.waitReason || "");
      fetch(wl.googleFormAction, { method: "POST", mode: "no-cors", body: fd }).then(function () {
        st.textContent = "Thanks. You're on the list. We'll email you when we're in your area.";
        st.className = "result ok";
      }, function () {
        st.textContent = "That didn't go through. Please try again in a minute.";
        st.className = "result warn";
      });
    } else {
      var subject = "KnifeRX: tell me when you're in " + (state.zip || "my area");
      var body = "Please email me when you're next in my area.\n\n" +
        "Name: " + (name || "") + "\nEmail: " + email + "\nZIP: " + (state.zip || "") +
        "\nKnife brands: " + state.brands.join(", ") +
        (state.count ? "\nAbout how many knives: " + state.count : "") + "\n";
      window.location.href = "mailto:" + wl.mailto + "?subject=" + encodeURIComponent(subject) +
        "&body=" + encodeURIComponent(body);
      st.textContent = "Your email app should open with a short note. Send it and you're on the list.";
      st.className = "result ok";
    }
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- visit request (12/26, decision 175d) ---------- */
  function fillRequestDates() {
    var sel = $("rq-date"); if (!sel) return;
    var area = T || state.area;
    var list = area ? nextBlocks(area, todayCentral(), 4) : [];
    sel.innerHTML = list.length ? list.map(function (b) { return "<option value=\"" + b.start + "\">" + esc(fmtDay(b.start)) + "</option>"; }).join("")
      : "<option value=\"\">Enter your ZIP above first</option>";
  }
  function sendRequest() {
    var st = $("rq-status");
    var times = Array.prototype.map.call(document.querySelectorAll('input[name="rq-time"]:checked'), function (el) { return el.value; });
    var r = { date: $("rq-date").value, times: times.join(", "), name: $("rq-name").value.trim(), phone: $("rq-phone").value.trim(),
      address: $("rq-addr").value.trim(), email: $("rq-email").value.trim(), zip: state.zip, area: state.areaName || (R.areas[T] || ""),
      brands: state.brands.join(", "), count: state.count, referral: $("code").value.trim(), option: state.opt,
      ownerHome: $("rq-owner").checked ? "yes" : "no", hp: ($("rq-hp") || {}).value || "" };
    if (!r.date) { st.textContent = "Please enter your ZIP code first so we can show your dates."; st.className = "result warn"; return; }
    if (!times.length) { st.textContent = "Please check at least one time of day."; st.className = "result warn"; return; }
    if (!r.name || r.phone.replace(/\D/g, "").length < 10) { st.textContent = "Please add your name and a 10-digit phone number."; st.className = "result warn"; return; }
    if (!$("rq-owner").checked) { st.textContent = "Please pick a time when the knife owner and main user can be home, then check the box."; st.className = "result warn"; return; }
    var done = function () { st.innerHTML = "<strong>Got it.</strong> We'll call you a few days before " + esc(fmtDay(r.date)) + " to set your time."; st.className = "result ok"; $("rq-send").disabled = true; };
    if (CONFIG.requestUrl) {
      fetch(CONFIG.requestUrl, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(r) })
        .then(done, function () { st.textContent = "That didn't go through. Please try again in a minute."; st.className = "result warn"; });
    } else {
      var body = Object.keys(r).filter(function (k) { return k !== "hp"; }).map(function (k) { return k + ": " + r[k]; }).join("\n");
      window.location.href = "mailto:" + CONFIG.waitlist.mailto + "?subject=" + encodeURIComponent("Visit request: " + r.area + " " + r.date) + "&body=" + encodeURIComponent(body);
      st.innerHTML = "<strong>Almost done:</strong> your email app should open with your request filled in. Press <strong>Send</strong> to finish. " +
        "If nothing opened, copy your request and email it to " + esc(CONFIG.waitlist.mailto) + ". <button type=\"button\" id=\"rq-copy\" class=\"btn ghost small\">Copy my request</button>";
      st.className = "result warn";
      var cp = $("rq-copy");
      if (cp) cp.addEventListener("click", function () {
        var t = "Visit request: " + r.area + " " + r.date + "\n" + body;
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { cp.textContent = "Copied"; }, function () { fallbackCopy(t); cp.textContent = "Copied"; });
        else { fallbackCopy(t); cp.textContent = "Copied"; }
      });
    }
  }

  /* ---------- wire up ---------- */
  document.querySelectorAll('input[name="brand"]').forEach(function (el) {
    el.addEventListener("change", readBrands);
  });
  document.querySelectorAll('input[name="count"]').forEach(function (el) {
    el.addEventListener("change", function () { state.count = el.value; renderSummary(); });
  });
  $("zip").addEventListener("input", function () {
    var z = $("zip").value.replace(/\D/g, "");
    if (z.length === 5) checkZip();
    else if (state.bucket) { state.bucket = ""; $("zip-result").textContent = ""; renderZip(); }
  });
  $("zip").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); checkZip(); } });
  $("zip-check").addEventListener("click", checkZip);
  document.querySelectorAll('input[name="opt"]').forEach(function (el) {
    el.addEventListener("change", function () { state.opt = el.value; renderOption(); });
  });
  $("code").addEventListener("input", renderSummary);
  renderTerritory();
  fillRequestDates();
  $("rq-send").addEventListener("click", sendRequest);
  $("copy").addEventListener("click", copyAnswers);
  $("wl-send").addEventListener("click", sendWaitlist);
  $("flow").addEventListener("submit", function (e) { e.preventDefault(); });
  $("book").href = CONFIG.bookingUrl;

  // Share links may carry a code (?r=ABC123) and a ZIP (?zip=77494).
  var code = params.get("r") || params.get("code") || params.get("ref");
  if (code) $("code").value = code.slice(0, 40);
  var pz = params.get("zip");
  if (pz) { $("zip").value = pz; checkZip(); }
  readBrands();
})();
