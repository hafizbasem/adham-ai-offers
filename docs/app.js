/* ADHAM AI PORTAL v7.0 PRO — Hotel-Grouped Excel View + Auto-Expiry + Excel/PDF Hub + Currency Converter
 * Implements 100% of Adham Ghazal's Voice Notes #1 & #2:
 *   1. Default Hotel-Grouped Excel View (every supplier offering the same hotel listed consecutively!)
 *   2. Automatic Expiry Filtering (expired offers move automatically out of the active table into Archive!)
 *   3. 1-Click 6-Sheet RTL Excel & Print-Grade RTL PDF + Customer-Ready Copy (no supplier phone!)
 *   4. Zero Masking, Zero PIN, Real Group Offers Only, iOS-safe Arabic TTS + STT.
 */
(() => {
  const DATA_URL = "./data/offers.json";
  const CACHE_KEY = "adham_ai_offers_cache_v90";
  // Reference FX rates from SAR (1 SAR -> target)
  const FX = { SAR: 1, USD: 0.2666, TRY: 9.65, EGP: 13.45, EUR: 0.246 };
  const CUR_LBL = { SAR: "ريال", USD: "$", TRY: "ليرة", EGP: "جنيه", EUR: "€" };
  const AR_MONTHS = { "01":"يناير","02":"فبراير","03":"مارس","04":"أبريل","05":"مايو","06":"يونيو","07":"يوليو","08":"أغسطس","09":"سبتمبر","10":"أكتوبر","11":"نوفمبر","12":"ديسمبر" };

  let state = {
    data: { offers: [], companies: [], hotels_grouped: [], stats: {}, updated_at: "" },
    tab: "active",
    viewMode: localStorage.getItem("adham_vmode_v7") || "grouped",
    query: "",
    chip: "",
    city: "",
    maxDist: "",
    company: "",
    sort: "hotel",
    currency: localStorage.getItem("adham_cur_v7") || "SAR",
    compareIds: [],
    fontPx: parseInt(localStorage.getItem("adham_font_px") || "19", 10),
    dark: localStorage.getItem("adham_dark") === "1",
  };

  let arVoice = null;
  let lastTtsEndedAt = 0;
  let activeRec = null;

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  }
  function normAr(s) {
    return (s || "").toLowerCase()
      .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
      .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
      .replace(/[\u064B-\u065F\u0640]/g, "");
  }
  function showToast(msg) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => t.classList.add("hidden"), 2800);
  }
  function applyPrefs() {
    document.documentElement.style.setProperty("--base-size", `${state.fontPx}px`);
    document.body.classList.toggle("dark", state.dark);
    document.getElementById("btnTheme").textContent = state.dark ? "☀️" : "🌙";
    document.getElementById("selCurrency").value = state.currency;
    document.querySelectorAll(".vmode-btn[data-vmode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.vmode === state.viewMode);
    });
  }

  function isOfferExpired(o) {
    if (o.is_expired || o.status === "expired") return true;
    const dt = o.date_to || "";
    if (dt.length === 10) {
      const today = new Date().toISOString().slice(0, 10);
      if (dt < today) return true;
    }
    return false;
  }

  function fmtPeriodAr(o) {
    const df = o.date_from || "", dt = o.date_to || "", st = o.season_tag || "";
    if (df.length === 10 && dt.length === 10) {
      const [y1, m1, d1] = df.split("-");
      const [y2, m2, d2] = dt.split("-");
      const base = (y1 === y2 && m1 === m2)
        ? `${parseInt(d1,10)} – ${parseInt(d2,10)} ${AR_MONTHS[m1] || m1} ${y1}`
        : `${parseInt(d1,10)} ${AR_MONTHS[m1] || m1} – ${parseInt(d2,10)} ${AR_MONTHS[m2] || m2} ${y2}`;
      return st && !base.includes(st) ? `${base} · ${st}` : base;
    }
    return st || "حسب التوافر";
  }

  function waDigits(p) { return (p || "").replace(/[^\d]/g, ""); }
  function cleanTel(p) { return (p || "").replace(/[^\d+]/g, ""); }
  function splitPhones(raw) {
    return String(raw || "").split(/[\/|,،]+/).map((s) => s.trim()).filter((s) => waDigits(s).length >= 8);
  }
  function phoneFlag(raw) {
    const d = waDigits(raw);
    if (d.startsWith("20")) return "🇪🇬";
    if (d.startsWith("966")) return "🇸🇦";
    if (d.startsWith("90")) return "🇹🇷";
    if (d.startsWith("971")) return "🇦🇪";
    return "📞";
  }

  function priceWithConvHtml(o) {
    if (!o.price_amount) return `<span style="color:var(--muted)">عند الاستفسار</span>`;
    const sar = Number(o.price_amount);
    const sarTxt = `${sar.toLocaleString("en-US", { maximumFractionDigits: 0 })} ريال`;
    if (state.currency === "SAR") return `<span class="price-big">${sarTxt}</span>`;
    const conv = Math.round(sar * (FX[state.currency] || 1));
    return `<span class="price-big">${sarTxt}</span> <span class="conv-tag">≈ ${conv.toLocaleString("en-US")} ${CUR_LBL[state.currency]}</span>`;
  }

  function formatCopyText(o, clientOnly = false) {
    const lines = [
      `🕋 ${o.hotel_canonical || o.title_ar} (${o.city_dest || "مكة المكرمة"})`,
      o.hotel_zone ? `📍 الموقع: ${o.hotel_zone}${o.haram_distance_m ? ` (~${o.haram_distance_m}م عن الحرم)` : ""}` : "",
      `📅 الفترة: ${fmtPeriodAr(o)}${o.nights ? ` (${o.nights} ليلة)` : ""}`,
      o.seats_or_rooms ? `🪑 التوفر: ${o.seats_or_rooms}` : "",
      o.price_amount ? `💰 السعر: ${Number(o.price_amount).toLocaleString("en-US")} ريال سعودي${o.price_note ? ` · ${o.price_note}` : ""}` : `💰 السعر: ${o.price_note || "عند الاستفسار"}`,
    ];
    if (!clientOnly) {
      lines.splice(1, 0, `🏢 الشركة العارضة: ${o.company_name || "غير مذكور"}`);
      if (o.phone) lines.push(`📞 التواصل: \u2066${o.phone}\u2069`);
      if (o.enrichment_note) lines.push(`ℹ️ نبذة: ${o.enrichment_note}`);
      lines.push(`🌐 ${o.portal_url || `https://hafizbasem.github.io/adham-ai-offers/#${o.id}`}`);
    } else {
      lines.push(`📞 للحجز والاستفسار: ASKA Yolculuk Turizm`);
    }
    return lines.filter(Boolean).join("\n\n");
  }

  function resolveArabicVoice() {
    if (!("speechSynthesis" in window)) return null;
    const vs = window.speechSynthesis.getVoices() || [];
    arVoice = vs.find((v) => /ar-SA/i.test(v.lang)) || vs.find((v) => /^ar/i.test(v.lang)) || null;
    return arVoice;
  }
  if ("speechSynthesis" in window) { resolveArabicVoice(); window.speechSynthesis.onvoiceschanged = resolveArabicVoice; }

  function speakOffer(o) {
    if (!("speechSynthesis" in window)) return showToast("القراءة الصوتية غير مدعومة هنا");
    try {
      if (activeRec) { activeRec.abort(); activeRec = null; }
      window.speechSynthesis.cancel();
      const parts = [
        o.hotel_canonical || o.title_ar,
        o.company_name ? `العارض ${o.company_name}` : "",
        `الفترة ${fmtPeriodAr(o)}`,
        o.price_amount ? `السعر ${o.price_amount} ريال سعودي` : "السعر عند الاستفسار",
      ].filter(Boolean);
      const u = new SpeechSynthesisUtterance(parts.join(" . "));
      u.lang = "ar-SA"; u.rate = 0.92;
      const v = resolveArabicVoice(); if (v) u.voice = v;
      u.onend = () => { lastTtsEndedAt = Date.now(); };
      window.speechSynthesis.speak(u);
      showToast("🔊 جاري قراءة العرض بصوت عربي واضح");
    } catch (_e) {}
  }

  function startVoiceSearch() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const banner = document.getElementById("voiceBanner");
    const btn = document.getElementById("btnVoice");
    if (!SR) return showToast("البحث الصوتي غير متاح هنا — يمكنك الكتابة مباشرة");
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    const waitMs = Math.max(0, 750 - (Date.now() - lastTtsEndedAt));
    setTimeout(() => {
      try {
        const rec = new SR(); activeRec = rec;
        rec.lang = "ar-SA"; rec.interimResults = true; rec.continuous = false;
        btn.classList.add("listening");
        banner.textContent = "🎙️ تفضل بالتحدث الآن... (مثال: فندق فوكو أو عروض رمضان أو المدينة)";
        banner.classList.remove("hidden");
        rec.onresult = (ev) => {
          const txt = Array.from(ev.results).map((r) => r[0].transcript).join(" ").trim();
          document.getElementById("searchInput").value = txt;
          state.query = txt; banner.textContent = `🎙️ سمعت: ${txt}`; render();
        };
        rec.onerror = () => { btn.classList.remove("listening"); banner.textContent = "لم أسمعك بوضوح — اضغط وتحدث مرة أخرى"; };
        rec.onend = () => { activeRec = null; btn.classList.remove("listening"); setTimeout(() => banner.classList.add("hidden"), 2800); };
        rec.start();
      } catch (_e) { btn.classList.remove("listening"); }
    }, waitMs);
  }

  function getFiltered(expiredOnly = false) {
    const q = normAr(`${state.query} ${state.chip}`.trim());
    let list = (state.data.offers || []).filter((o) => {
      const exp = isOfferExpired(o);
      if (expiredOnly && !exp) return false;
      if (!expiredOnly && exp) return false;
      if (state.city && !(o.city_dest || "").includes(state.city)) return false;
      if (state.maxDist) {
        const md = Number(state.maxDist);
        if (!o.haram_distance_m || Number(o.haram_distance_m) > md) return false;
      }
      if (state.company && o.company_name !== state.company) return false;
      if (!q) return true;
      const hay = normAr(JSON.stringify(o));
      return q.split(/\s+/).every((tok) => hay.includes(tok));
    });
    if (state.sort === "price_asc") {
      list.sort((a, b) => (a.price_amount || 9e9) - (b.price_amount || 9e9));
    } else if (state.sort === "dist_asc") {
      list.sort((a, b) => (a.haram_distance_m || 9e9) - (b.haram_distance_m || 9e9));
    } else if (state.sort === "newest") {
      list.sort((a, b) => (b.seq || 0) - (a.seq || 0));
    }
    return list;
  }

  function renderHotelGroupedExcel(list) {
    const groups = new Map();
    for (const o of list) {
      const k = o.hotel_canonical || o.airline_or_hotel || o.title_ar;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(o);
    }
    let html = "";
    for (const [hotelName, items] of groups.entries()) {
      items.sort((a, b) => (a.price_amount || 9e9) - (b.price_amount || 9e9));
      const first = items[0];
      const distTxt = first.haram_distance_m ? `📍 ~${first.haram_distance_m}م عن الحرم` : "";
      const minP = items.find((x) => x.price_amount)?.price_amount;
      html += `
        <section class="hotel-group-card">
          <div class="hotel-group-head">
            <h2 class="hotel-group-title">🏨 ${esc(hotelName)}</h2>
            <div class="hotel-group-meta">
              <span>${items.length} ${items.length === 1 ? "عرض نشط" : "عروض نشطة"}</span>
              <span>· ${esc(first.city_dest || "مكة المكرمة")}</span>
              ${distTxt ? `<span>· ${distTxt}</span>` : ""}
              ${minP ? `<span>· يبدأ من <b>${Number(minP).toLocaleString("en-US")} ر.س</b></span>` : ""}
            </div>
          </div>
          <div class="table-scroll">
            <table class="excel-table">
              <thead>
                <tr>
                  <th>الصورة</th>
                  <th>الرمز</th>
                  <th>🏢 الشركة العارضة</th>
                  <th>📅 الفترة</th>
                  <th>💰 السعر</th>
                  <th>📞 التواصل</th>
                  <th>⚡ إجراءات</th>
                </tr>
              </thead>
              <tbody>
                ${items.map((o) => {
                  const phones = splitPhones(o.phone);
                  const subCount = (o.sub_items || []).length;
                  return `
                    <tr id="${esc(o.id)}">
                      <td>${o.image_webp_mobile ? `<img class="excel-thumb poster-thumb" loading="lazy" src="./${esc(o.image_webp_mobile)}" data-hd="./${esc(o.image_webp_hd || o.image_webp_mobile)}" alt="${esc(o.id)}" />` : "—"}</td>
                      <td><strong><bdi dir="ltr">#${esc(o.id)}</bdi></strong></td>
                      <td>
                        <strong>${esc(o.company_name)}</strong>
                        ${o.supplier_trust_grade ? `<span style="display:inline-block;margin-right:4px;padding:1px 6px;border-radius:999px;font-size:0.68rem;font-weight:800;background:#dcfce7;color:#166534;border:1px solid #86efac">ثقة ${esc(o.supplier_trust_grade)}</span>` : ""}
                        ${o.seats_or_rooms ? `<div style="font-size:0.74rem;color:var(--muted)">${esc(o.seats_or_rooms)}</div>` : ""}
                        ${subCount ? `<div style="font-size:0.72rem;color:var(--emerald);font-weight:700">📋 ${subCount} تفاصيل فرعية</div>` : ""}
                        ${o.brochure_pdf_url ? `<div style="margin-top:3px"><a href="./${esc(o.brochure_pdf_url)}" target="_blank" rel="noopener" style="font-size:0.74rem;color:#0b4635;font-weight:700;text-decoration:underline">📄 كتيّب الفندق (PDF)</a></div>` : ""}
                      </td>
                      <td>${esc(fmtPeriodAr(o))}${o.nights ? `<div style="font-size:0.74rem;color:var(--muted)">${o.nights} ليلة</div>` : ""}</td>
                      <td>
                        ${priceWithConvHtml(o)}
                        ${o.arbitrage_signal === "HOT_ARBITRAGE" ? `<div style="font-size:0.72rem;color:#b45309;font-weight:800">🔥 فرصة سعرية مميزة</div>` : ""}
                        ${o.price_note ? `<div style="font-size:0.72rem;color:var(--muted);max-width:220px">${esc(o.price_note.slice(0,85))}</div>` : ""}
                      </td>
                      <td>${phones.length ? phones.map((p) => `<div style="margin-bottom:4px"><a class="mini-wa" target="_blank" rel="noopener" href="${esc(o.wa_me_inquiry_url || `https://wa.me/${waDigits(p)}`)}">${phoneFlag(p)} <bdi dir="ltr">${esc(p)}</bdi></a></div>`).join("") : "—"}</td>
                      <td>
                        <div style="display:flex;flex-wrap:wrap;gap:4px">
                          <button class="act-btn client" style="min-height:36px;padding:2px 8px;font-size:0.74rem" data-act="copy_client" data-id="${esc(o.id)}" title="نسخ عرض بدون رقم المورد">✨ للعميل</button>
                          <a class="act-btn pdf" style="min-height:36px;padding:2px 8px;font-size:0.74rem" href="${esc(o.pdf_url || `./exports/${o.id}.pdf`)}" target="_blank" rel="noopener">📄 PDF</a>
                          ${o.vcard_text ? `<a class="act-btn" style="min-height:36px;padding:2px 8px;font-size:0.74rem" href="data:text/vcard;charset=utf-8,${encodeURIComponent(o.vcard_text)}" download="${esc(o.id)}.vcf" title="حفظ رقم الشركة في جهات الاتصال">📇 جهة اتصال</a>` : ""}
                          <button class="act-btn" style="min-height:36px;padding:2px 8px;font-size:0.74rem" data-act="compare" data-id="${esc(o.id)}">${state.compareIds.includes(o.id) ? "✅" : "⚖️"}</button>
                        </div>
                      </td>
                    </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        </section>`;
    }
    return html;
  }

  function renderFullTable(list) {
    return `
      <section class="hotel-group-card">
        <div class="table-scroll">
          <table class="excel-table">
            <thead>
              <tr><th>#</th><th>🏨 الفندق</th><th>🏢 الشركة</th><th>📍 المدينة/المسافة</th><th>📅 الفترة</th><th>💰 السعر</th><th>📞 التواصل</th><th>📄 PDF</th></tr>
            </thead>
            <tbody>
              ${list.map((o) => {
                const phones = splitPhones(o.phone);
                return `<tr id="${esc(o.id)}">
                  <td><b>#${esc(o.id)}</b></td>
                  <td><b>${esc(o.hotel_canonical || o.title_ar)}</b></td>
                  <td>${esc(o.company_name)}</td>
                  <td>${esc(o.city_dest)}${o.haram_distance_m ? ` · ${o.haram_distance_m}م` : ""}</td>
                  <td>${esc(fmtPeriodAr(o))}</td>
                  <td>${priceWithConvHtml(o)}</td>
                  <td>${phones.map((p) => `<a class="mini-wa" target="_blank" rel="noopener" href="https://wa.me/${esc(waDigits(p))}">${phoneFlag(p)} <bdi dir="ltr">${esc(p)}</bdi></a>`).join(" ")}</td>
                  <td><a class="act-btn pdf" style="min-height:34px;padding:2px 8px" href="${esc(o.pdf_url || `./exports/${o.id}.pdf`)}" target="_blank">PDF</a></td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </section>`;
  }

  function renderCard(o) {
    const inCmp = state.compareIds.includes(o.id);
    const phones = splitPhones(o.phone);
    const wa0 = phones[0] ? waDigits(phones[0]) : "";
    const tel0 = phones[0] ? cleanTel(phones[0]) : "";
    const subs = o.sub_items || o.items || [];
    const exp = isOfferExpired(o);
    return `
      <article class="offer-card" id="${esc(o.id)}">
        <div class="card-badges">
          <span class="badge badge-id"><bdi dir="ltr">#${esc(o.id)}</bdi></span>
          <span class="badge ${exp ? "badge-expired" : "badge-active"}">${exp ? "منتهي الصلاحية" : "متاح الآن ✅"}</span>
          <span class="badge badge-gold">📍 ${esc(o.city_dest || "مكة المكرمة")}</span>
          ${o.haram_distance_m ? `<span class="badge badge-active">🚶 ~${o.haram_distance_m}م عن الحرم</span>` : ""}
          ${o.season_tag ? `<span class="badge badge-gold">🌙 ${esc(o.season_tag)}</span>` : ""}
        </div>
        <h2 class="card-title">🏨 ${esc(o.title_ar)}</h2>
        <div class="card-grid">
          <div class="card-details">
            <div class="field-row"><span class="field-label">🏢 الشركة العارضة:</span> ${esc(o.company_name)}</div>
            <div class="field-row"><span class="field-label">📍 المنطقة:</span> ${esc(o.hotel_zone || o.city_dest)}</div>
            <div class="field-row"><span class="field-label">📅 الفترة:</span> ${esc(fmtPeriodAr(o))}${o.nights ? ` (${o.nights} ليلة)` : ""}</div>
            ${o.seats_or_rooms ? `<div class="field-row"><span class="field-label">🪑 التوفر:</span> ${esc(o.seats_or_rooms)}</div>` : ""}
            <div class="field-row"><span class="field-label">💰 السعر:</span> ${priceWithConvHtml(o)}${o.price_note ? `<div style="font-size:0.8rem;color:var(--muted)">${esc(o.price_note)}</div>` : ""}</div>
            ${phones.length ? `<div class="field-row"><span class="field-label">📞 التواصل:</span><div class="phone-chip-row">${phones.map((p) => `<a class="mini-wa" target="_blank" rel="noopener" href="https://wa.me/${esc(waDigits(p))}">${phoneFlag(p)} <bdi dir="ltr">${esc(p)}</bdi></a>`).join("")}</div></div>` : ""}
            ${subs.length ? `<div class="items-box">${subs.map((it) => `<span class="item-pill"><b>${esc(it.label)}</b>${it.price_amount ? ` · ${Number(it.price_amount).toLocaleString("en-US")} ر.س` : ""}</span>`).join("")}</div>` : ""}
            ${o.enrichment_note ? `<div class="extra-box"><strong>ℹ️ نبذة والتحقق:</strong> ${esc(o.enrichment_note)}</div>` : ""}
          </div>
          ${o.image_webp_mobile ? `<img class="poster-thumb" loading="lazy" src="./${esc(o.image_webp_mobile)}" data-hd="./${esc(o.image_webp_hd || o.image_webp_mobile)}" alt="${esc(o.title_ar)}" />` : ""}
        </div>
        <div class="actions-grid">
          <button class="act-btn" data-act="speak" data-id="${esc(o.id)}">🔊 استمع</button>
          ${wa0 ? `<a class="act-btn wa" target="_blank" rel="noopener" href="https://wa.me/${esc(wa0)}">💬 واتساب الشركة</a>` : ""}
          ${tel0 ? `<a class="act-btn primary" href="tel:${esc(tel0)}">📞 اتصال</a>` : ""}
          <button class="act-btn client" data-act="copy_client" data-id="${esc(o.id)}">✨ نسخ للعميل</button>
          <button class="act-btn" data-act="copy" data-id="${esc(o.id)}">📋 نسخ للفريق</button>
          <a class="act-btn pdf" href="${esc(o.pdf_url || `./exports/${o.id}.pdf`)}" target="_blank">📄 PDF داخلي</a>
          <a class="act-btn pdf" href="${esc(o.pdf_client_url || `./exports/${o.id}-client.pdf`)}" target="_blank">🎁 PDF للعميل</a>
          <button class="act-btn" data-act="compare" data-id="${esc(o.id)}">${inCmp ? "✅ في المقارنة" : "⚖️ قارن"}</button>
        </div>
      </article>`;
  }

  function exportFilteredCsv() {
    const list = getFiltered(state.tab === "expired");
    const hdr = ["الرمز","الفندق","الشركة","المدينة","المسافة(م)","الفترة","السعر","العملة","تفاصيل السعر","الهاتف"];
    const rows = [hdr, ...list.map((o) => [
      o.id, o.hotel_canonical || o.title_ar, o.company_name, o.city_dest,
      o.haram_distance_m || "", fmtPeriodAr(o), o.price_amount || "", o.price_currency || "",
      o.price_note || "", o.phone || "",
    ])];
    const csv = "\uFEFF" + rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ADHAM-Filtered-${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    showToast(`📊 تم تصدير ${list.length} عرض إلى Excel CSV`);
  }

  function populateCompanyFilter() {
    const sel = document.getElementById("fCompany");
    const cur = state.company;
    const cos = state.data.companies || [];
    sel.innerHTML = `<option value="">🏢 كل الشركات (${cos.length})</option>` +
      cos.map((c) => `<option value="${esc(c.name)}">${esc(c.name)} (${c.active_count || c.offers_count})</option>`).join("");
    sel.value = cur;
  }

  function render() {
    applyPrefs();
    const all = state.data.offers || [];
    const activeAll = all.filter((o) => !isOfferExpired(o));
    const expiredAll = all.filter((o) => isOfferExpired(o));
    const companies = state.data.companies || [];
    const hotelsCnt = new Set(activeAll.map((o) => o.hotel_canonical || o.title_ar)).size;

    document.getElementById("kpiStrip").innerHTML = `
      <div class="kpi"><strong>${activeAll.length}</strong><span>عروض نشطة</span></div>
      <div class="kpi"><strong>${hotelsCnt}</strong><span>فنادق مجمّعة</span></div>
      <div class="kpi"><strong>${companies.length}</strong><span>شركات وموردون</span></div>
      <div class="kpi"><strong>${activeAll.filter((o) => (o.city_dest||"").includes("المدينة")).length}</strong><span>فنادق المدينة</span></div>
      <div class="kpi"><strong>${expiredAll.length}</strong><span>منتهية (مؤرشفة)</span></div>`;

    const main = document.getElementById("mainContent");

    if (state.tab === "companies") {
      main.innerHTML = companies.length ? companies.map((c) => `
        <article class="offer-card">
          <h2 class="card-title">🏢 ${esc(c.name)}</h2>
          <div class="field-row"><span class="field-label">📊 العروض النشطة:</span> ${c.active_count ?? c.offers_count} عرض</div>
          <div class="field-row"><span class="field-label">📍 المدن:</span> ${(c.cities || []).join(" · ") || "مكة المكرمة"}</div>
          <div class="field-row"><span class="field-label">📞 التواصل:</span><div class="phone-chip-row">${(c.phones || []).map((p) => `<a class="mini-wa" target="_blank" rel="noopener" href="https://wa.me/${esc(waDigits(p))}">${phoneFlag(p)} <bdi dir="ltr">${esc(p)}</bdi></a>`).join("")}</div></div>
          ${c.notes ? `<div class="extra-box">${esc(c.notes)}</div>` : ""}
          <div class="actions-grid">
            <button class="act-btn primary" data-filter-co="${esc(c.name)}">🔍 عرض جميع عروض هذه الشركة</button>
          </div>
        </article>`).join("") : `<div class="offer-card">لا توجد شركات بعد.</div>`;
      return;
    }

    if (state.tab === "compare") {
      const chosen = state.compareIds.length ? activeAll.filter((o) => state.compareIds.includes(o.id)) : activeAll.filter((o) => o.price_amount).slice(0, 4);
      if (!chosen.length) { main.innerHTML = `<div class="offer-card">اختر عرضين أو أكثر بالضغط على ⚖️ للمقارنة.</div>`; return; }
      const bestP = Math.min(...chosen.filter((x) => x.price_amount).map((x) => x.price_amount));
      const bestD = Math.min(...chosen.filter((x) => x.haram_distance_m).map((x) => x.haram_distance_m));
      main.innerHTML = `
        <section class="hotel-group-card">
          <div class="hotel-group-head"><h2 class="hotel-group-title">⚖️ مقارنة مباشرة (${chosen.length} عروض)</h2></div>
          <div class="table-scroll">
            <table class="excel-table">
              <thead><tr><th>الفندق</th><th>الشركة</th><th>المسافة للحرم</th><th>الفترة</th><th>السعر</th><th>التواصل</th></tr></thead>
              <tbody>
                ${chosen.map((o) => `<tr>
                  <td><b>#${esc(o.id)} · ${esc(o.hotel_canonical || o.title_ar)}</b></td>
                  <td>${esc(o.company_name)}</td>
                  <td style="${o.haram_distance_m === bestD ? "background:var(--green-soft);font-weight:900" : ""}">${o.haram_distance_m ? `${o.haram_distance_m}م ${o.haram_distance_m === bestD ? "🏆 الأقرب" : ""}` : "—"}</td>
                  <td>${esc(fmtPeriodAr(o))}</td>
                  <td style="${o.price_amount === bestP ? "background:var(--green-soft);font-weight:900" : ""}">${priceWithConvHtml(o)} ${o.price_amount === bestP ? "🏆 الأرخص" : ""}</td>
                  <td>${splitPhones(o.phone).slice(0,1).map((p) => `<a class="mini-wa" target="_blank" href="https://wa.me/${esc(waDigits(p))}">${phoneFlag(p)} <bdi dir="ltr">${esc(p)}</bdi></a>`).join("")}</td>
                </tr>`).join("")}
              </tbody>
            </table>
          </div>
        </section>`;
      return;
    }

    if (state.tab === "exports") {
      main.innerHTML = `
        <article class="offer-card">
          <h2 class="card-title">📊 مركز تحميل ملفات Excel و PDF الرسمية</h2>
          <p>تُحدَّث هذه الملفات تلقائياً مع كل عرض جديد في مجموعة الواتساب، مع تصفية تلقائية للعروض المنتهية.</p>
          <div class="actions-grid">
            <a class="act-btn wa" href="./exports/ADHAM-Offers-Latest.xlsx" download>📊 تحميل ملف Excel الكامل (6 صفحات + رسم بياني)</a>
            <a class="act-btn pdf" href="./exports/ADHAM-Catalog-Latest.pdf" target="_blank">📄 تحميل كتالوج PDF الكامل (بالصور وجدول الفنادق)</a>
            <button class="act-btn client" id="btnExportCsv2">⬇️ تصدير الفلتر الحالي CSV</button>
          </div>
          <h3 style="margin-top:18px;color:var(--emerald)">📄 بروشورات PDF فردية لكل عرض (نسخة داخلية + نسخة جاهزة للعميل بدون رقم المورد):</h3>
          <div class="items-box">
            ${activeAll.map((o) => `
              <div class="item-pill" style="display:flex;gap:8px;align-items:center">
                <b>#${esc(o.id)} ${esc((o.hotel_canonical||o.title_ar).slice(0,26))}</b>
                <a class="mini-wa" href="./exports/${esc(o.id)}.pdf" target="_blank">📄 داخلي</a>
                <a class="mini-wa" style="background:var(--gold-soft);color:#7c5200" href="./exports/${esc(o.id)}-client.pdf" target="_blank">🎁 للعميل</a>
              </div>`).join("")}
          </div>
        </article>`;
      document.getElementById("btnExportCsv2")?.addEventListener("click", exportFilteredCsv);
      return;
    }

    const list = getFiltered(state.tab === "expired");
    if (!list.length) {
      main.innerHTML = `<div class="offer-card">${state.tab === "expired" ? "✅ لا توجد عروض منتهية الصلاحية حالياً — جميع العروض نشطة!" : "لا توجد نتائج مطابقة للبحث — جرب إزالة الفلتر أو الضغط على الكل."}</div>`;
      return;
    }
    if (state.viewMode === "grouped") main.innerHTML = renderHotelGroupedExcel(list);
    else if (state.viewMode === "table") main.innerHTML = renderFullTable(list);
    else main.innerHTML = list.map(renderCard).join("");

    const hashId = location.hash.replace(/^#/, "");
    if (hashId) {
      const el = document.getElementById(hashId);
      if (el) { el.classList.add("highlighted"); setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "center" }), 120); }
    }
  }

  async function loadData(force = false) {
    try {
      const resp = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.data = await resp.json();
      localStorage.setItem(CACHE_KEY, JSON.stringify(state.data));
      const ts = (state.data.updated_at || state.data.generated_at || "").slice(0, 16).replace("T", " ");
      const cnt = (state.data.stats && state.data.stats.active) || state.data.count || 0;
      document.getElementById("syncMeta").innerHTML = `آخر تحديث: <bdi dir="ltr">${esc(ts || "الآن")}</bdi> · <b>${cnt} عرض نشط</b> · مفتوح 100%`;
      populateCompanyFilter();
      render();
      if (force) showToast("✅ تم تحديث العروض والملفات");
    } catch (_e) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) { state.data = JSON.parse(cached); populateCompanyFilter(); }
      document.getElementById("syncMeta").textContent = "وضع عدم الاتصال (النسخة المحفوظة)";
      render();
    }
  }

  document.addEventListener("click", (e) => {
    const img = e.target.closest(".poster-thumb");
    if (img) {
      document.getElementById("lbImg").src = img.dataset.hd || img.src;
      document.getElementById("lightbox").classList.remove("hidden");
      return;
    }
    const fco = e.target.closest("[data-filter-co]");
    if (fco) {
      state.company = fco.dataset.filterCo;
      state.tab = "active";
      document.getElementById("fCompany").value = state.company;
      document.querySelectorAll(".nav-btn").forEach((n) => n.classList.toggle("active", n.dataset.tab === "active"));
      render();
      showToast(`🏢 تصفية عروض: ${state.company}`);
      return;
    }
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const o = (state.data.offers || []).find((x) => x.id === btn.dataset.id);
    if (!o) return;
    if (btn.dataset.act === "speak") speakOffer(o);
    if (btn.dataset.act === "copy") navigator.clipboard?.writeText(formatCopyText(o, false)).then(() => showToast("📋 تم نسخ البطاقة الكاملة للفريق"));
    if (btn.dataset.act === "copy_client") navigator.clipboard?.writeText(formatCopyText(o, true)).then(() => showToast("✨ تم نسخ عرض جاهز للعميل (بدون رقم المورد)"));
    if (btn.dataset.act === "compare") {
      state.compareIds = state.compareIds.includes(o.id) ? state.compareIds.filter((x) => x !== o.id) : [...state.compareIds, o.id];
      render();
      showToast(state.compareIds.includes(o.id) ? "⚖️ أُضيف للمقارنة" : "أُزيل من المقارنة");
    }
  });

  document.getElementById("lbClose").onclick = () => document.getElementById("lightbox").classList.add("hidden");
  document.getElementById("lightbox").onclick = (e) => { if (e.target.id === "lightbox") e.target.classList.add("hidden"); };
  document.getElementById("btnFontUp").onclick = () => { state.fontPx = Math.min(26, state.fontPx + 2); localStorage.setItem("adham_font_px", state.fontPx); applyPrefs(); };
  document.getElementById("btnFontDown").onclick = () => { state.fontPx = Math.max(15, state.fontPx - 2); localStorage.setItem("adham_font_px", state.fontPx); applyPrefs(); };
  document.getElementById("btnTheme").onclick = () => { state.dark = !state.dark; localStorage.setItem("adham_dark", state.dark ? "1" : "0"); applyPrefs(); };
  document.getElementById("btnRefresh").onclick = () => loadData(true);
  document.getElementById("btnVoice").onclick = startVoiceSearch;
  document.getElementById("btnExportCsv").onclick = exportFilteredCsv;
  document.getElementById("selCurrency").onchange = (e) => { state.currency = e.target.value; localStorage.setItem("adham_cur_v7", state.currency); render(); };
  document.getElementById("searchInput").addEventListener("input", (e) => { state.query = e.target.value; render(); });
  document.getElementById("fCity").onchange = (e) => { state.city = e.target.value; render(); };
  document.getElementById("fDist").onchange = (e) => { state.maxDist = e.target.value; render(); };
  document.getElementById("fCompany").onchange = (e) => { state.company = e.target.value; render(); };
  document.getElementById("fSort").onchange = (e) => { state.sort = e.target.value; render(); };

  document.querySelectorAll(".vmode-btn[data-vmode]").forEach((b) => {
    b.onclick = () => { state.viewMode = b.dataset.vmode; localStorage.setItem("adham_vmode_v7", state.viewMode); render(); };
  });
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

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
  applyPrefs();
  loadData(false);
})();
