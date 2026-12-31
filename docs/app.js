/* ADHAM AI AGENT v4.0 — Open Zero-Masking Offline-First Mobile Arabic PWA
 * Features: iOS-safe Arabic TTS + STT anti-Zombie-Mic, Bi-Di phone <bdi dir="ltr">,
 * Font zoom (+أ/-أ), 1-Tap Call / WhatsApp Negotiation / Share / Copy, Compare, Deep Links.
 */
(() => {
  const DATA_URL = "./data/offers.json";
  const CACHE_KEY = "adham_ai_offers_cache_v4";
  let state = {
    data: { offers: [], companies: [], stats: {}, updated_at: "" },
    tab: "all",
    query: "",
    chip: "",
    compareIds: [],
    fontPx: parseInt(localStorage.getItem("adham_font_px") || "19", 10),
    dark: localStorage.getItem("adham_dark") === "1",
    viewMode: localStorage.getItem("adham_view_mode") || "cards",
  };

  let arVoice = null;
  let lastTtsEndedAt = 0;
  let activeRec = null;

  function applyPrefs() {
    document.documentElement.style.setProperty("--base-size", `${state.fontPx}px`);
    document.body.classList.toggle("dark", state.dark);
    document.getElementById("btnTheme").textContent = state.dark ? "☀️" : "🌙";
    const vb = document.getElementById("btnViewMode");
    if (vb) vb.textContent = state.viewMode === "table" ? "🃏" : "📊";
  }

  function showToast(msg) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => t.classList.add("hidden"), 2600);
  }

  function normAr(s) {
    return (s || "")
      .toLowerCase()
      .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/[\u064B-\u065F\u0640]/g, "");
  }

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // iOS Safari Arabic voice resolver (handles voiceschanged async drop bug)
  function resolveArabicVoice() {
    if (!("speechSynthesis" in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    arVoice = voices.find((v) => /ar-SA/i.test(v.lang)) || voices.find((v) => /^ar/i.test(v.lang)) || null;
    return arVoice;
  }
  if ("speechSynthesis" in window) {
    resolveArabicVoice();
    window.speechSynthesis.onvoiceschanged = resolveArabicVoice;
  }

  function speakOffer(o) {
    if (!("speechSynthesis" in window)) {
      showToast("ميزة القراءة الصوتية غير مدعومة في هذا المتصفح");
      return;
    }
    try {
      if (activeRec) { activeRec.abort(); activeRec = null; }
      window.speechSynthesis.cancel();
      const parts = [
        o.title_ar || o.company_name,
        o.company_name ? `شركة ${o.company_name}` : "",
        o.airline_or_hotel || "",
        o.date_from && o.date_to ? `الفترة من ${o.date_from} إلى ${o.date_to}` : "",
        o.price_amount ? `السعر ${o.price_amount} ${o.price_currency}` : (o.price_note || "السعر غير مذكور"),
        o.phone ? `رقم التواصل ${o.phone}` : "",
      ].filter(Boolean);
      const u = new SpeechSynthesisUtterance(parts.join(" . "));
      u.lang = "ar-SA";
      u.rate = 0.92;
      const v = resolveArabicVoice();
      if (v) u.voice = v;
      u.onend = () => { lastTtsEndedAt = Date.now(); };
      u.onerror = () => { lastTtsEndedAt = Date.now(); };
      window.speechSynthesis.speak(u);
      showToast("🔊 جاري قراءة العرض بصوت عربي واضح");
    } catch (_e) {
      showToast("تعذر تشغيل الصوت الآن");
    }
  }

  // iOS Safari visibilitychange clean audio reset
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      if (activeRec) { try { activeRec.abort(); } catch (_e) {} activeRec = null; }
      document.getElementById("btnVoice").classList.remove("listening");
    }
  });

  function startVoiceSearch() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const banner = document.getElementById("voiceBanner");
    const btn = document.getElementById("btnVoice");
    if (!SR) {
      showToast("البحث الصوتي غير متاح هنا — يمكنك الكتابة مباشرة");
      return;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    // 750ms iOS Safari anti-Zombie-Mic safety buffer after TTS
    const waitMs = Math.max(0, 750 - (Date.now() - lastTtsEndedAt));
    setTimeout(() => {
      try {
        const rec = new SR();
        activeRec = rec;
        rec.lang = "ar-SA";
        rec.interimResults = true;
        rec.continuous = false;
        let started = false;
        btn.classList.add("listening");
        banner.textContent = "🎙️ تفضل بالتحدث الآن... (مثال: عروض قيصري أو فنادق المدينة)";
        banner.classList.remove("hidden");

        // 2s iOS Zombie Mic watchdog
        const wd = setTimeout(() => {
          if (!started) {
            try { rec.abort(); } catch (_e) {}
            btn.classList.remove("listening");
            banner.textContent = "عذراً، لم أسمعك جيداً — اضغط وتحدث مرة أخرى";
          }
        }, 2500);

        rec.onstart = () => { started = true; clearTimeout(wd); };
        rec.onresult = (ev) => {
          const txt = Array.from(ev.results).map((r) => r[0].transcript).join(" ").trim();
          document.getElementById("searchInput").value = txt;
          state.query = txt;
          banner.textContent = `🎙️ سمعت: ${txt}`;
          render();
        };
        rec.onerror = () => {
          clearTimeout(wd);
          btn.classList.remove("listening");
          banner.textContent = "عذراً، لم أسمعك جيداً — اضغط زر التحدث مرة أخرى";
        };
        rec.onend = () => {
          clearTimeout(wd);
          activeRec = null;
          btn.classList.remove("listening");
          setTimeout(() => banner.classList.add("hidden"), 3000);
        };
        rec.start();
      } catch (_e) {
        btn.classList.remove("listening");
      }
    }, waitMs);
  }

  function formatShareText(o) {
    const lines = [
      `📌 ${o.title_ar || o.company_name} (#${o.id})`,
      o.company_name ? `🏢 الشركة: ${o.company_name}` : "",
      o.airline_or_hotel ? `✈️ العرض: ${o.airline_or_hotel}` : "",
      o.date_from && o.date_to ? `📅 الفترة: ${o.date_from} ⬅️ ${o.date_to}${o.nights ? ` (${o.nights} ليلة)` : ""}` : "",
      o.seats_or_rooms ? `🪑 المتاح: ${o.seats_or_rooms}` : "",
      o.price_amount ? `💰 السعر: ${o.price_amount} ${o.price_currency}` : `💰 السعر: ${o.price_note || "غير مذكور"}`,
      o.phone ? `📞 التواصل: \u2066${o.phone}\u2069` : "",
      o.enrichment_note ? `💡 معلومة إضافية: ${o.enrichment_note}` : "",
      `🌐 ${o.portal_url || `https://hafizbasem.github.io/adham-ai-offers/#${o.id}`}`,
    ].filter(Boolean);
    return lines.join("\n\n");
  }

  function statusBadge(st) {
    const map = {
      active: ["متاح الآن", "badge-active"],
      negotiating: ["قيد التفاوض", "badge-kandil"],
      option_hold: ["حجز مبدئي (أوبشن)", "badge-kandil"],
      booked: ["تم الحجز ✅", "badge-booked"],
      settled: ["مكتمل", "badge-booked"],
      rejected: ["مرفوض", "badge-visa"],
      expired: ["منتهي", "badge-visa"],
    };
    const [lbl, cls] = map[st] || ["متاح", "badge-active"];
    return `<span class="badge ${cls}">${lbl}</span>`;
  }

  function cleanTel(phone) {
    return (phone || "").replace(/[^\d+]/g, "");
  }

  function waDigits(phone) {
    return (phone || "").replace(/[^\d]/g, "");
  }

  function splitPhones(raw) {
    return String(raw || "")
      .split(/[\/|,،]+/)
      .map((s) => s.trim())
      .filter((s) => waDigits(s).length >= 8);
  }

  function phoneFlag(raw) {
    const d = waDigits(raw);
    if (d.startsWith("20")) return "🇪🇬";
    if (d.startsWith("966")) return "🇸🇦";
    if (d.startsWith("90")) return "🇹🇷";
    if (d.startsWith("971")) return "🇦🇪";
    if (d.startsWith("962")) return "🇯🇴";
    if (d.startsWith("965")) return "🇰🇼";
    return "📞";
  }

  function fmtPrice(amt, cur) {
    if (!amt) return "";
    const num = Number(amt).toLocaleString("en-US", { maximumFractionDigits: 0 });
    const cMap = { SAR: "ريال سعودي", USD: "دولار", TRY: "ليرة تركية", EUR: "يورو" };
    return `${num} ${cMap[(cur || "").toUpperCase()] || cur || ""}`.trim();
  }

  function renderTableView(list) {
    return `
      <div class="table-card">
        <table class="offers-table">
          <thead>
            <tr>
              <th>#</th>
              <th>🏨 الفندق / العرض</th>
              <th>🏢 العارض</th>
              <th>📅 الفترة</th>
              <th>💰 السعر</th>
              <th>📞 التواصل</th>
            </tr>
          </thead>
          <tbody>
            ${list.map((o) => {
              const phones = splitPhones(o.phone);
              const period = o.date_from && o.date_to
                ? `<bdi dir="ltr">${esc(o.date_from)}</bdi> ⬅️ <bdi dir="ltr">${esc(o.date_to)}</bdi>`
                : (o.title_ar && o.title_ar.includes("رمضان") ? "رمضان 1448هـ" : "حسب التوافر");
              const price = o.price_amount ? `<strong>${esc(fmtPrice(o.price_amount, o.price_currency))}</strong>` : esc(o.price_note || "عند الاستفسار");
              const pHtml = phones.length
                ? phones.map((p) => `<div style="margin-bottom:4px">${phoneFlag(p)} <bdi dir="ltr">${esc(p)}</bdi> <a class="mini-wa" target="_blank" rel="noopener" href="https://wa.me/${esc(waDigits(p))}">💬</a></div>`).join("")
                : "غير مذكور";
              return `
                <tr id="${esc(o.id)}">
                  <td><strong><bdi dir="ltr">#${esc(o.id)}</bdi></strong></td>
                  <td><strong>${esc(o.airline_or_hotel || o.title_ar)}</strong>${o.hotel_zone ? `<div style="font-size:0.75rem;color:var(--muted)">${esc(o.hotel_zone)}</div>` : ""}</td>
                  <td>${esc(o.company_name || "غير مذكور")}</td>
                  <td>${period}</td>
                  <td>${price}</td>
                  <td>${pHtml}</td>
                </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>`;
  }

  function renderOfferCard(o) {
    const inCompare = state.compareIds.includes(o.id);
    const phoneList = splitPhones(o.phone);
    const firstPhone = phoneList[0] || "";
    const phoneClean = cleanTel(firstPhone);
    const waNum = waDigits(firstPhone);
    const negMsg = encodeURIComponent(`السلام عليكم ${o.company_name || ""}، نحن شركة ASKA Yolculuk Turizm ونهتم بعرضكم (${o.title_ar || o.airline_or_hotel} · ${o.date_from || ""}). نرجو تزويدنا بأفضل سعر صافي (B2B) والتوفر الحالي.`);
    const shareMsg = encodeURIComponent(formatShareText(o));

    const itemsHtml = (o.items && o.items.length)
      ? `<div class="items-box">${o.items.map((it, i) => `
          <div class="item-pill">
            <strong>${i + 1}.</strong>
            <bdi dir="ltr">${esc(it.date_from)} ⬅️ ${esc(it.date_to)}</bdi>
            ${it.nights ? ` (${it.nights} ليلة)` : ""}
            ${it.origin || it.destination ? ` · ${esc(it.origin)} ⬅️ ${esc(it.destination)}` : ""}
            ${it.quantity ? ` · <strong>${it.quantity}</strong>` : ""}
            ${it.notes ? ` · ${esc(it.notes)}` : ""}
          </div>`).join("")}</div>`
      : "";

    const priceHtml = o.price_amount
      ? `<strong>${esc(fmtPrice(o.price_amount, o.price_currency))}</strong> ${o.price_note ? `· ${esc(o.price_note)}` : ""}`
      : (o.price_quad || o.price_triple || o.price_double
          ? `رباعي: ${o.price_quad || "-"} | ثلاثي: ${o.price_triple || "-"} | ثنائي: ${o.price_double || "-"} (${esc(o.price_currency)})`
          : esc(o.price_note || "غير مذكور في الإعلان (عند الاستفسار)"));

    const imgHtml = o.image_webp_mobile
      ? `<img class="poster-thumb" loading="lazy" src="./${esc(o.image_webp_mobile)}" data-hd="./${esc(o.image_webp_hd || o.image_webp_mobile)}" alt="${esc(o.title_ar)}" />`
      : "";

    return `
      <article class="offer-card" id="${esc(o.id)}">
        <div class="card-badges">
          <span class="badge badge-id"><bdi dir="ltr">#${esc(o.id)}</bdi></span>
          ${statusBadge(o.status)}
          ${o.kandil_tags ? `<span class="badge badge-kandil">🌟 ${esc(o.kandil_tags)}</span>` : ""}
          ${o.visa_compatibility ? `<span class="badge badge-visa">🛂 ${esc(o.visa_compatibility)}</span>` : ""}
        </div>

        <h2 class="card-title">${esc(o.title_ar || o.company_name)}</h2>

        <div class="field-list">
          ${o.company_name ? `<div class="field-row"><span class="field-label">🏢 الشركة / المصدر:</span> ${esc(o.company_name)}</div>` : ""}
          ${o.airline_or_hotel ? `<div class="field-row"><span class="field-label">${o.offer_type === "hotel" ? "🏨 الفندق / العرض:" : "✈️ العرض:"}</span> ${esc(o.airline_or_hotel)}</div>` : ""}
          ${o.hotel_zone ? `<div class="field-row"><span class="field-label">📍 المنطقة:</span> ${esc(o.hotel_zone)} ${o.haram_distance_m ? `(${o.haram_distance_m}م من الحرم)` : ""}</div>` : ""}
          ${o.date_from && o.date_to ? `<div class="field-row"><span class="field-label">📅 الفترة:</span> <bdi dir="ltr">${esc(o.date_from)}</bdi> ⬅️ <bdi dir="ltr">${esc(o.date_to)}</bdi>${o.nights ? ` (${o.nights} ليلة)` : ""}</div>` : ""}
          ${o.seats_or_rooms ? `<div class="field-row"><span class="field-label">🪑 المتاح:</span> ${esc(o.seats_or_rooms)} ${o.booked_units ? `· محجوز: ${o.booked_units}` : ""}</div>` : ""}
          <div class="field-row"><span class="field-label">💰 السعر:</span> ${priceHtml}</div>
          ${phoneList.length ? `<div class="field-row"><span class="field-label">📞 التواصل:</span><div class="phone-chip-row">${phoneList.map((p) => `<a class="mini-wa" target="_blank" rel="noopener" href="https://wa.me/${esc(waDigits(p))}">${phoneFlag(p)} <bdi dir="ltr">${esc(p)}</bdi></a>`).join("")}</div></div>` : ""}
        </div>

        ${itemsHtml}
        ${o.enrichment_note ? `<div class="extra-box"><strong>💡 معلومة إضافية:</strong> ${esc(o.enrichment_note)}</div>` : ""}
        ${o.trust_flags ? `<div class="extra-box" style="border-color:#dc2626"><strong>🛡️ ملاحظة تحقق:</strong> ${esc(o.trust_flags)}</div>` : ""}

        <div class="source-box">
          📥 <strong>كيف ومصدر الحفظ:</strong>
          ${esc(o.source_group || "مجموعة ADHAM AI AGENT")}
          ${o.source_sender ? ` · المرسل: ${esc(o.source_sender)}` : ""}
          ${o.sent_by ? ` · بواسطة: ${esc(o.sent_by)}` : ""}
          ${o.reason_saved ? ` · ${esc(o.reason_saved)}` : ""}
          ${o.created_at ? ` · <bdi dir="ltr">${esc(o.created_at.slice(0, 16).replace("T", " "))}</bdi>` : ""}
        </div>

        ${imgHtml}

        <div class="actions-grid">
          <button class="act-btn speak" data-act="speak" data-id="${esc(o.id)}">🔊 استمع للعرض</button>
          ${phoneClean ? `<a class="act-btn primary" href="tel:${esc(phoneClean)}">📞 اتصال مباشر</a>` : `<button class="act-btn" data-act="compare" data-id="${esc(o.id)}">${inCompare ? "✅ في المقارنة" : "⚖️ أضف للمقارنة"}</button>`}
          ${waNum ? `<a class="act-btn wa" target="_blank" rel="noopener" href="https://wa.me/${esc(waNum)}?text=${negMsg}">💬 واتساب الشركة</a>` : ""}
          <a class="act-btn" target="_blank" rel="noopener" href="https://wa.me/?text=${shareMsg}">📤 إرسال للواتساب</a>
          <button class="act-btn" data-act="copy" data-id="${esc(o.id)}">📋 نسخ البطاقة</button>
          <button class="act-btn" data-act="compare" data-id="${esc(o.id)}">${inCompare ? "✅ مختار للمقارنة" : "⚖️ قارن هذا العرض"}</button>
        </div>
      </article>`;
  }

  function filteredOffers() {
    const q = normAr(`${state.query} ${state.chip}`.trim());
    return (state.data.offers || []).filter((o) => {
      if (state.tab === "flight" && o.offer_type !== "flight") return false;
      if (state.tab === "hotel" && o.offer_type !== "hotel") return false;
      if (!q) return true;
      const hay = normAr(JSON.stringify(o));
      return q.split(/\s+/).every((tok) => hay.includes(tok));
    });
  }

  function render() {
    applyPrefs();
    const offers = state.data.offers || [];
    const companies = state.data.companies || [];
    const activeCnt = offers.filter((o) => !["expired", "rejected", "deleted_by_sender"].includes(o.status)).length;
    document.getElementById("kpiStrip").innerHTML = `
      <div class="kpi"><strong>${offers.length}</strong><span>إجمالي العروض</span></div>
      <div class="kpi"><strong>${activeCnt}</strong><span>عروض متاحة</span></div>
      <div class="kpi"><strong>${companies.length}</strong><span>شركات وموردون</span></div>`;

    const main = document.getElementById("mainContent");
    if (state.tab === "companies") {
      if (!companies.length) {
        main.innerHTML = `<div class="offer-card">لا توجد شركات مسجلة بعد.</div>`;
        return;
      }
      main.innerHTML = companies.map((c) => `
        <article class="offer-card">
          <h2 class="card-title">🏢 ${esc(c.name)}</h2>
          <div class="field-list">
            <div class="field-row"><span class="field-label">📊 عدد العروض:</span> ${c.offers_count}</div>
            <div class="field-row"><span class="field-label">⭐ التقييم:</span> ${Math.round(c.trust_score || 75)} / 100</div>
            <div class="field-row"><span class="field-label">📞 الأرقام:</span> ${(c.phones || []).length ? c.phones.map((p) => `<bdi dir="ltr">${esc(p)}</bdi>`).join(" · ") : "غير مذكور"}</div>
            ${c.notes ? `<div class="field-row"><span class="field-label">📝 ملاحظات:</span> ${esc(c.notes)}</div>` : ""}
          </div>
          ${(c.phones && c.phones[0]) ? `
          <div class="actions-grid">
            <a class="act-btn primary" href="tel:${esc(cleanTel(c.phones[0]))}">📞 اتصال</a>
            <a class="act-btn wa" target="_blank" rel="noopener" href="https://wa.me/${esc(waDigits(c.phones[0]))}">💬 واتساب</a>
          </div>` : ""}
        </article>`).join("");
      return;
    }

    if (state.tab === "compare") {
      const chosen = state.compareIds.length
        ? offers.filter((o) => state.compareIds.includes(o.id))
        : offers.slice(0, 3);
      if (!chosen.length) {
        main.innerHTML = `<div class="offer-card">اختر عرضين أو أكثر للمقارنة.</div>`;
        return;
      }
      main.innerHTML = `
        <div class="offer-card">
          <h2 class="card-title">⚖️ مقارنة سريعة (${chosen.length} عروض)</h2>
          <div class="field-list">
            ${chosen.map((o) => `
              <div class="field-row">
                <strong>#${esc(o.id)} — ${esc(o.company_name || o.title_ar)}</strong><br/>
                📅 <bdi dir="ltr">${esc(o.date_from || "-")}</bdi> ⬅️ <bdi dir="ltr">${esc(o.date_to || "-")}</bdi> ${o.nights ? `(${o.nights} ليلة)` : ""}<br/>
                💰 ${o.price_amount ? `<bdi dir="ltr">${o.price_amount} ${esc(o.price_currency)}</bdi>` : esc(o.price_note || "غير مذكور")}<br/>
                📞 ${o.phone ? `<bdi dir="ltr">${esc(o.phone)}</bdi>` : "غير مذكور"}
              </div>`).join("")}
          </div>
        </div>`;
      return;
    }

    const list = filteredOffers();
    if (!list.length) {
      main.innerHTML = `<div class="offer-card">لا توجد نتائج مطابقة للبحث — جرب كلمة أخرى أو اضغط "الكل".</div>`;
      return;
    }
    main.innerHTML = state.viewMode === "table" ? renderTableView(list) : list.map(renderOfferCard).join("");

    // Handle deep link hash (#AD-001)
    const hashId = location.hash.replace(/^#/, "");
    if (hashId) {
      const el = document.getElementById(hashId);
      if (el) {
        el.classList.add("highlighted");
        setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
      }
    }
  }

  async function loadData(force = false) {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached && !force) {
        state.data = JSON.parse(cached);
        render();
      }
      const resp = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.data = await resp.json();
      localStorage.setItem(CACHE_KEY, JSON.stringify(state.data));
      const ts = (state.data.updated_at || "").slice(0, 16).replace("T", " ");
      document.getElementById("syncMeta").innerHTML = `محدّث: <bdi dir="ltr">${esc(ts || "الآن")}</bdi> · مفتوح بدون قيود`;
      render();
      if (force) showToast("✅ تم تحديث العروض");
    } catch (_e) {
      document.getElementById("syncMeta").textContent = "وضع عدم الاتصال (النسخة المحفوظة)";
      render();
    }
  }

  // Event delegation
  document.addEventListener("click", (e) => {
    const img = e.target.closest(".poster-thumb");
    if (img) {
      document.getElementById("lbImg").src = img.dataset.hd || img.src;
      document.getElementById("lightbox").classList.remove("hidden");
      return;
    }
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const id = btn.dataset.id;
    const o = (state.data.offers || []).find((x) => x.id === id);
    if (!o) return;
    if (btn.dataset.act === "speak") speakOffer(o);
    if (btn.dataset.act === "copy") {
      navigator.clipboard?.writeText(formatShareText(o)).then(() => showToast("📋 تم نسخ البطاقة بنجاح"));
    }
    if (btn.dataset.act === "compare") {
      if (state.compareIds.includes(id)) state.compareIds = state.compareIds.filter((x) => x !== id);
      else state.compareIds.push(id);
      render();
      showToast(state.compareIds.includes(id) ? "⚖️ أُضيف للمقارنة" : "أُزيل من المقارنة");
    }
  });

  document.getElementById("lbClose").onclick = () => document.getElementById("lightbox").classList.add("hidden");
  document.getElementById("lightbox").onclick = (e) => { if (e.target.id === "lightbox") e.target.classList.add("hidden"); };
  document.getElementById("btnFontUp").onclick = () => { state.fontPx = Math.min(26, state.fontPx + 2); localStorage.setItem("adham_font_px", state.fontPx); applyPrefs(); };
  document.getElementById("btnFontDown").onclick = () => { state.fontPx = Math.max(15, state.fontPx - 2); localStorage.setItem("adham_font_px", state.fontPx); applyPrefs(); };
  document.getElementById("btnTheme").onclick = () => { state.dark = !state.dark; localStorage.setItem("adham_dark", state.dark ? "1" : "0"); applyPrefs(); };
  const btnViewMode = document.getElementById("btnViewMode");
  if (btnViewMode) btnViewMode.onclick = () => { state.viewMode = state.viewMode === "table" ? "cards" : "table"; localStorage.setItem("adham_view_mode", state.viewMode); render(); showToast(state.viewMode === "table" ? "📊 عرض الجدول" : "🃏 عرض البطاقات"); };
  document.getElementById("btnRefresh").onclick = () => loadData(true);
  document.getElementById("btnVoice").onclick = startVoiceSearch;
  document.getElementById("searchInput").addEventListener("input", (e) => { state.query = e.target.value; render(); });

  document.querySelectorAll(".chip").forEach((ch) => {
    ch.onclick = () => {
      document.querySelectorAll(".chip").forEach((x) => x.classList.remove("active"));
      ch.classList.add("active");
      state.chip = ch.dataset.chip || "";
      render();
    };
  });

  document.querySelectorAll(".nav-btn").forEach((nb) => {
    nb.onclick = () => {
      document.querySelectorAll(".nav-btn").forEach((x) => x.classList.remove("active"));
      nb.classList.add("active");
      state.tab = nb.dataset.tab;
      render();
    };
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  applyPrefs();
  loadData(false);
})();
