(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const apiBase = String((window.HAX_PASSWORD_CONFIG || {}).API_BASE_URL || "").replace(/\/+$/, "");
  let adminToken = "";
  let busy = false;

  async function api(path, options) {
    options = options || {};
    const headers = new Headers(options.headers || {});
    if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    if (adminToken) headers.set("Authorization", "Bearer " + adminToken);
    const response = await fetch(apiBase + path, Object.assign({}, options, { headers }));
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "تعذر إكمال الطلب (" + response.status + ").");
    return data;
  }
  function showMsg(text, color, target) {
    const node = $(target || "msg");
    node.textContent = text;
    if (color) node.style.color = color;
  }
  function loginView(visible) {
    $("masterLoginBox").classList.toggle("hidden", !visible);
    $("controlPanel").classList.toggle("hidden", visible);
  }
  async function loginMaster() {
    if (busy) return;
    const password = $("masterLoginPassword").value;
    if (!password) return showMsg("أدخل كلمة مرور الإدارة.", "var(--danger-red)", "loginMsg");
    busy = true;
    $("masterLoginButton").disabled = true;
    showMsg("جارٍ التحقق من بيانات الدخول...", "var(--accent-glow)", "loginMsg");
    try {
      const data = await api("/api/auth/admin/login", {
        method: "POST",
        body: JSON.stringify({ password })
      });
      adminToken = data.token;
      await loadMasterControl();
      $("masterLoginPassword").value = "";
      showMsg("", "", "loginMsg");
      loginView(false);
      showMsg("تم تسجيل الدخول إلى لوحة التحكم.", "var(--success-green)");
    } catch (error) {
      showMsg("خطأ: " + error.message, "var(--danger-red)", "loginMsg");
    } finally {
      busy = false;
      $("masterLoginButton").disabled = false;
    }
  }

  async function loadAdminData() {
    const [overview, settings, resellerData, keyData] = await Promise.all([
      api("/api/admin/overview"), api("/api/admin/settings"),
      api("/api/admin/resellers"), api("/api/admin/keys")
    ]);
    $("totalResellersStat").textContent = overview.resellers || 0;
    $("totalKeysStat").textContent = overview.keys || 0;
    $("maintClientToggle").checked = !!settings.maintenance.client;
    $("maintResellerToggle").checked = !!settings.maintenance.reseller;
    $("basePriceInput").value = Number(settings.basePrice || 0).toFixed(2);
    $("currentPriceDisplay").textContent = Number(settings.basePrice || 0).toFixed(2);
    const resellers = resellerData.resellers || [];
    $("adminResellersTableBody").innerHTML = resellers.length ? resellers.map(r =>
      '<tr><td><input class="reseller-cb" type="checkbox" value="'+r.id+'"></td><td>'+escapeHtml(r.label)+'<br><small>'+escapeHtml(r.displayCode)+'</small></td><td>'+Number(r.balance||0).toFixed(2)+'</td><td>'+Number(r.keysCount||0)+'</td><td><button class="mini-danger" data-admin-act="delres" data-id="'+r.id+'">حذف</button></td></tr>'
    ).join("") : '<tr><td colspan="5">لا يوجد موزعون.</td></tr>';
    $("chargeSelectReseller").innerHTML = '<option value="">اختر الموزع</option>'+resellers.map(r=>'<option value="'+r.id+'">'+escapeHtml(r.label)+' — '+Number(r.balance||0).toFixed(2)+'</option>').join("");
    const keys = keyData.keys || [];
    $("adminKeysTableBody").innerHTML = keys.length ? keys.map(k => {
      const expiresAtTime = k.expiresAt ? Date.parse(k.expiresAt) : NaN;
      const started = k.started === true || Number.isFinite(expiresAtTime);
      const expired = k.status === "EXPIRED" || (started && expiresAtTime <= Date.now());
      const distributionBanned = k.banReason === "subscription_distribution";
      const stopped = k.isActive === false || k.status === "STOPPED";
      const active = !stopped && !expired;
      const statusText = distributionBanned ? "محظور: محاولة توزيع الاشتراك" : (stopped ? "موقوف" : (expired ? "منتهي" : (started ? "نشط" : "لم يبدأ")));
      const models = Array.isArray(k.activations) && k.activations.length ? k.activations.map(a => escapeHtml(a.model || "الموديل غير متاح")).join("، ") : "لم يتم تفعيل المفتاح بعد";
      return '<tr><td style="word-break:break-all">'+escapeHtml(k.code)+'<br><small style="color:#ff7180">الأجهزة: '+models+'</small></td><td>'+escapeHtml(k.resellerLabel||"الإدارة")+'</td><td>'+statusText+'</td><td>'+Number(k.usedDevices||0)+' / '+Number(k.devices||1)+'</td><td><button class="mini-action" data-admin-act="togglekey" data-id="'+k.id+'" data-active="'+(!active)+'">'+(active?'إيقاف':'تفعيل')+'</button><button class="mini-action" data-admin-act="resetkey" data-id="'+k.id+'">تصفير الأجهزة</button><button class="mini-danger" data-admin-act="delkey" data-id="'+k.id+'">حذف</button></td></tr>';
    }).join("") : '<tr><td colspan="5">لا توجد مفاتيح.</td></tr>';
  }
  const securityEventLabels = {
    admin_login_success: "دخول المدير",
    admin_login_failed: "فشل دخول المدير",
    reseller_login_success: "دخول موزع",
    reseller_login_failed: "فشل دخول موزع",
    key_created: "إنشاء مفتاح",
    key_activated: "تفعيل مفتاح",
    key_disabled: "إيقاف مفتاح",
    key_enabled: "إعادة تفعيل مفتاح",
    key_deleted: "حذف مفتاح",
    key_device_unlinked: "إلغاء ربط جهاز",
    key_expired: "انتهاء مفتاح",
    happ_hwid_bound: "ربط Happ",
    happ_hwid_mismatch: "محاولة مشاركة اشتراك",
    key_locked_another_device: "محاولة جهاز آخر",
    subscription_distribution_banned: "حظر بسبب التوزيع",
    invalid_key_attempt: "محاولة مفتاح غير صالح",
    reseller_created: "إنشاء موزع",
    reseller_deleted: "حذف موزع",
    reseller_balance_changed: "تغيير رصيد",
    maintenance_changed: "تغيير الصيانة",
    manual_backup_created: "نسخة احتياطية",
    backup_restored: "استعادة نسخة"
  };
  function securityDate(value) {
    if (!value) return "—";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("ar-DZ");
  }
  function securityBytes(value) {
    const n = Number(value || 0);
    if (!n) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return (n / Math.pow(1024, i)).toFixed(i ? 1 : 0) + " " + units[i];
  }
  async function loadSecurityData() {
    const status = $("securityHealthStatus");
    status.textContent = "جارٍ فحص الحماية والنسخ الاحتياطي...";
    try {
      const results = await Promise.all([
        api("/api/admin/security/overview"),
        api("/api/admin/security/devices"),
        api("/api/admin/security/events?limit=50"),
        api("/api/admin/security/backup/list"),
        api("/api/admin/security/health"),
        api("/api/security/attacks"),
        api("/api/security/bans")
      ]);
      const overview = results[0], devices = results[1].devices || [];
      const events = results[2].events || [], backups = results[3].backups || [];
      const health = results[4];
      const attacks = results[5].attacks || [], bans = results[6].bans || [];
      const stats = [
        ["المفاتيح", overview.keys],
        ["النشطة", overview.activeKeys],
        ["المنتهية", overview.expiredKeys],
        ["المحظورة", overview.bannedKeys],
        ["أجهزة Happ المرتبطة", overview.deviceBound],
        ["محاولات مريبة آخر 24 ساعة", overview.recentFailedAttempts],
        ["سجل الهجمات", overview.attackEvents || attacks.length],
        ["الهجمات الشديدة", overview.severeAttacks || 0],
        ["عناوين IP المحظورة", overview.bannedIps || bans.length]
      ];
      $("securityStats").innerHTML = stats.map(item =>
        '<div class="stat-card"><div class="stat-num">' + escapeHtml(item[1]) +
        '</div><div class="stat-lbl">' + escapeHtml(item[0]) + '</div></div>'
      ).join("");
      const healthLines = [
        "حالة API: " + (health.api === "online" ? "متصل ✅" : "غير متاح ❌"),
        "وحدة تخزين البيانات: " + (health.dataVolumeWritable ? "تعمل ✅" : "تحتاج فحصاً ❌"),
        "ملف البيانات: " + (health.dataFileReadable ? "مقروء ✅" : "غير مقروء ❌"),
        "تنبيهات Telegram: " + (health.telegramConfigured ? "مهيأة ✅" : "غير مهيأة ⚠️"),
        "تشفير النسخ: " + (health.backupConfigured ? "مفعّل ✅" : "غير مفعّل ⚠️"),
        "عدد النسخ: " + Number(health.backupCount || 0) + " / 30",
        "آخر فحص: " + securityDate(health.checkedAt)
      ];
      status.textContent = healthLines.join("\n");
      $("securityDevicesBody").innerHTML = devices.length ? devices.map(d => {
        const statusLabel = d.distributionBanned ? "محظور" : ({
          ACTIVE:"نشط", NOT_STARTED:"لم يبدأ", EXPIRED:"منتهي", STOPPED:"موقوف", BANNED:"محظور"
        }[d.status] || d.status || "غير معروف");
        const device = d.deviceModel ? escapeHtml(d.deviceModel) + (d.platform ? "<br><small>" + escapeHtml(d.platform) + "</small>" : "") : "لم يُفعّل";
        const lastSeen = d.lastHappSeenAt || d.lastSeenAt;
        const lastSeenHtml = lastSeen ? "<br><small>آخر اتصال: " + escapeHtml(securityDate(lastSeen)) + "</small>" : "";
        const bound = d.happHwidBound ? "مرتبط ✅<br><small>" + escapeHtml(securityDate(d.happHwidBoundAt)) + "</small>" : "لم يُربط بعد";
        const detail = d.distributionAttemptAt ? '<br><small style="color:#ff7180">محاولة: '+escapeHtml(securityDate(d.distributionAttemptAt))+'</small>' : "";
        return '<tr><td>****' + escapeHtml(d.keySuffix) + '</td><td>' + escapeHtml(d.resellerLabel) +
          '</td><td>' + device + lastSeenHtml + '</td><td>' + bound + detail + '</td><td>' + escapeHtml(statusLabel) +
          '</td><td><button class="mini-action" data-security-act="unlink" data-id="' + escapeHtml(d.id) + '">إلغاء الربط</button></td></tr>';
      }).join("") : '<tr><td colspan="6">لا توجد مفاتيح.</td></tr>';
      $("securityEventsBody").innerHTML = events.length ? events.map(e => {
        const meta = e.metadata || {};
        const bits = [];
        if (meta.keySuffix) bits.push("مفتاح ****" + meta.keySuffix);
        if (meta.reason) bits.push(meta.reason);
        if (meta.count !== undefined) bits.push("عدد: " + meta.count);
        if (meta.amount !== undefined) bits.push("قيمة: " + meta.amount);
        if (meta.deviceModel) bits.push(meta.deviceModel);
        return '<tr><td>' + escapeHtml(securityEventLabels[e.eventType] || e.eventType) +
          '</td><td>' + escapeHtml(e.actorRole || "system") +
          '</td><td>' + escapeHtml(bits.join(" · ") || "—") +
          '</td><td>' + escapeHtml(securityDate(e.at)) + '</td></tr>';
      }).join("") : '<tr><td colspan="4">لا توجد أحداث مسجلة بعد.</td></tr>';

      const attackLabels = {
        command_injection:"حقن أوامر", sql_injection:"حقن SQL", xss:"XSS",
        path_traversal:"تجاوز المسارات", automated_scanner_probe:"فحص آلي/مسار حساس",
        script_or_cli_access:"CLI / سكربت", authentication_attempt:"محاولة تسجيل دخول",
        admin_login_failed:"فشل تسجيل دخول الإدارة"
      };
      const severityLabels = {critical:"حرجة",high:"عالية",medium:"متوسطة",low:"منخفضة",info:"معلومات"};
      $("securityAttacksBody").innerHTML = attacks.length ? attacks.map(a => {
        const device = [a.platform, a.deviceModel].filter(Boolean).join(" · ");
        const ua = a.userAgent || "غير متاح";
        const key = a.keySuffix ? "مفتاح ينتهي بـ ••••" + a.keySuffix : "لم يُرسل مفتاح";
        const fingerprint = a.keyFingerprint ? "بصمة " + a.keyFingerprint : "";
        const details = [
          String(a.method || "GET") + " " + String(a.route || "/"),
          "HTTP " + Number(a.statusCode || 0),
          a.attemptedUsername ? "اسم مستخدم مدخل: " + a.attemptedUsername : "",
          key, fingerprint
        ].filter(Boolean).join("<br>");
        return '<tr><td><b>' + escapeHtml(attackLabels[a.category] || a.category || "غير معروف") +
          '</b><br><small>' + escapeHtml(severityLabels[a.severity] || a.severity || "") +
          '</small><br><small>' + escapeHtml(a.source || "") + ' · ' + escapeHtml(a.clientType || "") +
          '</small></td><td style="word-break:break-all">' + escapeHtml(a.ip || "—") + '</td><td style="word-break:break-word">' +
          escapeHtml(details).replace(/&lt;br&gt;/g,"<br>") + '</td><td style="word-break:break-word">' +
          escapeHtml(device) + '<br><small>' + escapeHtml(ua) + '</small></td><td>' +
          escapeHtml(securityDate(a.at)) + (a.autoBanned ? '<br><small style="color:#ff7180">حُظر تلقائياً</small>' : '') +
          '</td><td>' + (a.banned ? '<span style="color:#ff7180">محظور</span>' :
          '<button class="mini-danger" data-security-act="banip" data-id="' + escapeHtml(a.ip || "") + '">حظر IP</button>') +
          '</td></tr>';
      }).join("") : '<tr><td colspan="6">لا توجد محاولات مسجلة حتى الآن.</td></tr>';
      $("securityBansBody").innerHTML = bans.length ? bans.map(b =>
        '<tr><td style="word-break:break-all">' + escapeHtml(b.ip || "—") +
        '</td><td>' + escapeHtml(b.reason || "—") + '</td><td>' + escapeHtml(b.source || b.type || "يدوي") +
        '</td><td>' + escapeHtml(b.expiresAt ? securityDate(b.expiresAt) : "دائم") +
        '</td><td><button class="mini-action" data-security-act="unban" data-id="' + escapeHtml(b.id) + '">رفع الحظر</button></td></tr>'
      ).join("") : '<tr><td colspan="5">لا توجد عناوين محظورة.</td></tr>';
      $("securityBackupsBody").innerHTML = backups.length ? backups.map(b =>
        '<tr><td style="word-break:break-all">' + escapeHtml(b.id) +
        '</td><td>' + escapeHtml(b.kind) + '</td><td>' + escapeHtml(securityBytes(b.sizeBytes)) +
        '</td><td>' + escapeHtml(securityDate(b.createdAt)) +
        '</td><td><button class="mini-action" data-security-act="download" data-id="' + escapeHtml(b.id) + '">تنزيل</button>' +
        '<button class="mini-danger" data-security-act="restore" data-id="' + escapeHtml(b.id) + '">استعادة</button></td></tr>'
      ).join("") : '<tr><td colspan="5">لا توجد نسخ مشفرة بعد.</td></tr>';
    } catch (error) {
      status.textContent = "تعذر تحميل مركز الحماية: " + error.message;
      showMsg("فشل تحديث مركز الحماية: " + error.message, "var(--danger-red)");
    }
  }
  async function createSecurityBackup() {
    if (!confirm("إنشاء نسخة احتياطية مشفرة الآن؟")) return;
    try {
      const data = await api("/api/admin/security/backup", { method: "POST" });
      showMsg("تم إنشاء النسخة المشفرة: " + data.backup.id, "var(--success-green)");
      await loadSecurityData();
    } catch (error) {
      showMsg("تعذر إنشاء النسخة: " + error.message, "var(--danger-red)");
    }
  }
  async function securityAction(action, id) {
    try {
      if (action === "banip") {
        if (!id || !confirm("حظر عنوان IP " + id + " من الموقع ولوحات الإدارة؟")) return;
        const reason = prompt("سبب الحظر:", "نشاط أمني مشبوه") || "حظر إداري";
        await api("/api/security/ban", { method:"POST", body:JSON.stringify({ ip:id, reason }) });
        showMsg("تم حظر عنوان IP.", "var(--success-green)");
        await loadSecurityData();
        return;
      }
      if (action === "unban") {
        if (!confirm("رفع الحظر عن هذا العنوان؟")) return;
        await api("/api/security/bans/" + encodeURIComponent(id), { method:"DELETE" });
        showMsg("تم رفع الحظر.", "var(--success-green)");
        await loadSecurityData();
        return;
      }
      if (action === "unlink") {
        if (!confirm("سيتم إلغاء ربط الجهاز وإبطال رابط Happ القديم لهذا المفتاح. هل تريد المتابعة؟")) return;
        const result = await api("/api/admin/security/keys/" + encodeURIComponent(id) + "/unlink", { method: "POST" });
        showMsg(result.message || "تم إلغاء الربط.", "var(--success-green)");
        await loadAdminData();
        await loadSecurityData();
        return;
      }
      if (action === "download") {
        const response = await fetch(apiBase + "/api/admin/security/backup/" + encodeURIComponent(id) + "/download", {
          headers: { Authorization: "Bearer " + adminToken },
          cache: "no-store"
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || "تعذر تنزيل النسخة.");
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = id;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        return;
      }
      if (action === "restore") {
        const phrase = prompt("تحذير: الاستعادة تستبدل بيانات المفاتيح الحالية. اكتب RESTORE للمتابعة:");
        if (phrase !== "RESTORE") return;
        const result = await api("/api/admin/security/backup/" + encodeURIComponent(id) + "/restore", {
          method: "POST", body: JSON.stringify({ confirm: "RESTORE" })
        });
        showMsg("تمت الاستعادة. نسخة الأمان قبل الاستعادة: " + result.safetyBackup, "var(--success-green)");
        await loadAdminData();
        await loadSecurityData();
      }
    } catch (error) {
      showMsg("تعذر تنفيذ الإجراء: " + error.message, "var(--danger-red)");
    }
  }
  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  }
  async function addReseller() {
    const label = $("addResellerCode").value.trim();
    const balance = Number($("addResellerBal").value);
    if (!Number.isFinite(balance) || balance < 0) return showMsg("أدخل رصيداً صالحاً.", "var(--danger-red)");
    try {
      const data = await api("/api/admin/resellers", {method:"POST",body:JSON.stringify({label:label || "موزع جديد",balance})});
      $("addResellerCode").value = "";
      await loadAdminData();
      showMsg("تم إنشاء الموزع. رمز الدخول: "+data.accessCode, "var(--success-green)");
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(data.accessCode).catch(()=>{});
    } catch(e) { showMsg("خطأ: "+e.message,"var(--danger-red)"); }
  }
  async function chargeBalance(action) {
    const id=$("chargeSelectReseller").value, amount=Number($("chargeAmount").value);
    if(!id || !Number.isFinite(amount) || amount<=0) return showMsg("اختر موزعاً وأدخل مبلغاً صالحاً.","var(--danger-red)");
    try {
      await api("/api/admin/resellers/"+encodeURIComponent(id)+"/balance",{method:"PATCH",body:JSON.stringify({amount,action})});
      $("chargeAmount").value=""; await loadAdminData(); showMsg("تم تحديث رصيد الموزع.","var(--success-green)");
    } catch(e){showMsg("خطأ: "+e.message,"var(--danger-red)");}
  }
  async function updatePrice() {
    const price=Number($("basePriceInput").value);
    if(!Number.isFinite(price)||price<0) return showMsg("السعر غير صالح.","var(--danger-red)");
    try { const d=await api("/api/admin/settings",{method:"PATCH",body:JSON.stringify({price})}); $("currentPriceDisplay").textContent=Number(d.basePrice).toFixed(2); showMsg("تم حفظ السعر.","var(--success-green)"); }
    catch(e){showMsg("خطأ: "+e.message,"var(--danger-red)");}
  }
  async function generateAdminKeys() {
    const durationAmount=Number($("adminKeyDurationAmount").value), durationUnit=Number($("adminKeyDurationUnit").value), durationMs=durationAmount*durationUnit, devices=Number($("adminKeyDevices").value), quantity=Number($("adminKeyQuantity").value);
    if(!Number.isSafeInteger(durationMs)||durationMs<1000||durationMs>31536000000) return showMsg("المدة من ثانية واحدة إلى 365 يوماً.","var(--danger-red)");
    if(!Number.isInteger(quantity)||quantity<1||quantity>50) return showMsg("الكمية يجب أن تكون بين 1 و50.","var(--danger-red)");
    try {
      const d=await api("/api/admin/keys",{method:"POST",body:JSON.stringify({durationMs,devices,quantity})});
      const generatedCodes=(d.keys||[]).map(k=>k.code).filter(Boolean);
      $("adminGeneratedKeys").textContent=generatedCodes.join("\n");
      $("copyGeneratedKeysBtn").style.display=generatedCodes.length ? "block" : "none";
      await loadAdminData(); showMsg("تم إنشاء المفاتيح بنجاح.","var(--success-green)");
    } catch(e){showMsg("خطأ: "+e.message,"var(--danger-red)");}
  }
  async function adminAction(action,id,el) {
    try {
      if(action==="delres") { if(!confirm("حذف الموزع وكل مفاتيحه؟")) return; await api("/api/admin/resellers/"+encodeURIComponent(id),{method:"DELETE"}); }
      if(action==="delkey") { if(!confirm("حذف هذا المفتاح؟")) return; await api("/api/admin/keys/"+encodeURIComponent(id),{method:"DELETE"}); }
      if(action==="resetkey") { if(!confirm("تصفير الأجهزة المرتبطة بهذا المفتاح؟")) return; await api("/api/admin/keys/"+encodeURIComponent(id)+"/reset",{method:"POST"}); }
      if(action==="togglekey") await api("/api/admin/keys/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify({isActive:el.dataset.active==="true"})});
      await loadAdminData(); showMsg("تم تنفيذ العملية.","var(--success-green)");
    } catch(e){showMsg("خطأ: "+e.message,"var(--danger-red)");}
  }
  async function deleteSelectedResellers() {
    const ids=Array.from(document.querySelectorAll(".reseller-cb:checked")).map(x=>x.value);
    if(!ids.length) return showMsg("حدد موزعاً واحداً على الأقل.","var(--danger-red)");
    if(!confirm("حذف "+ids.length+" موزع؟")) return;
    try { for(const id of ids) await api("/api/admin/resellers/"+encodeURIComponent(id),{method:"DELETE"}); await loadAdminData(); showMsg("تم حذف الموزعين المحددين.","var(--success-green)"); }
    catch(e){showMsg("خطأ: "+e.message,"var(--danger-red)");}
  }
  async function deleteAllKeys() {
    if(!confirm("تحذير: حذف جميع مفاتيح النظام؟")) return;
    try { const d=await api("/api/admin/keys",{method:"DELETE"}); await loadAdminData(); showMsg("تم حذف "+d.deleted+" مفتاح.","var(--success-green)"); }
    catch(e){showMsg("خطأ: "+e.message,"var(--danger-red)");}
  }

  async function loadMasterControl() {
    await loadAdminData();
    await loadSecurityData();
  }
  async function toggleMaintenanceState(type) {
    const input = $(type === "client" ? "maintClientToggle" : "maintResellerToggle");
    const requested = input.checked;
    try {
      const body = {};
      body[type] = requested;
      await api("/api/admin/settings/maintenance", {
        method: "PATCH",
        body: JSON.stringify(body)
      });
      showMsg(requested ? "تم تفعيل وضع الصيانة." : "تم إيقاف وضع الصيانة.", requested ? "var(--danger-red)" : "var(--success-green)");
    } catch (error) {
      input.checked = !requested;
      showMsg("خطأ: " + error.message, "var(--danger-red)");
    }
  }
  function checkStrength(value) {
    const meter = $("strengthMeter");
    const fill = $("strengthFill");
    if (!value) {
      meter.style.display = "none";
      fill.style.width = "0%";
      return;
    }
    meter.style.display = "block";
    let score = 0;
    if (value.length >= 14) score++;
    if (/[a-z]/.test(value)) score++;
    if (/[A-Z]/.test(value)) score++;
    if (/[0-9]/.test(value)) score++;
    if (/[^A-Za-z0-9]/.test(value)) score++;
    fill.style.width = (score * 20) + "%";
    fill.style.backgroundColor = score <= 2 ? "var(--danger-red)" : score <= 4 ? "var(--warning-yellow)" : "var(--success-green)";
  }
  function toggleVisibility(id, button) {
    const input = $(id);
    const reveal = input.type === "password";
    input.type = reveal ? "text" : "password";
    button.style.color = reveal ? "var(--accent-glow)" : "";
  }
  function setLoading(loading) {
    $("submitBtn").disabled = loading;
    $("spin").style.display = loading ? "inline-block" : "none";
    $("btnText").textContent = loading ? "جارٍ التنفيذ..." : "تحديث كلمة السر وطرد الجلسات ➔";
  }
  async function changeAdminPassword() {
    if (busy) return;
    const currentPassword = $("oldPass").value;
    const newPassword = $("newPass").value;
    if (!currentPassword || !newPassword) return showMsg("يرجى ملء جميع الخانات المطلوبة.", "var(--danger-red)");
    if (newPassword.length < 14 || !/[a-z]/.test(newPassword) || !/[A-Z]/.test(newPassword) ||
        !/[0-9]/.test(newPassword) || !/[^A-Za-z0-9]/.test(newPassword)) {
      return showMsg("كلمة المرور تحتاج 14 حرفاً على الأقل وحروفاً كبيرة وصغيرة ورقماً ورمزاً.", "var(--warning-yellow)");
    }
    busy = true;
    setLoading(true);
    showMsg("جارٍ التحقق وتحديث كلمة المرور...", "var(--accent-glow)");
    try {
      const data = await api("/api/admin/settings/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword })
      });
      adminToken = "";
      $("oldPass").value = "";
      $("newPass").value = "";
      $("strengthMeter").style.display = "none";
      loginView(true);
      showMsg("تم: " + data.message + " سجّل الدخول بكلمة المرور الجديدة.", "var(--success-green)", "loginMsg");
      showMsg(data.message + " يجب تسجيل الدخول مجدداً.", "var(--success-green)");
    } catch (error) {
      showMsg("خطأ: " + error.message, "var(--danger-red)");
    } finally {
      busy = false;
      setLoading(false);
    }
  }
  function logoutMaster() {
    adminToken = "";
    $("masterLoginPassword").value = "";
    $("oldPass").value = "";
    $("newPass").value = "";
    $("strengthMeter").style.display = "none";
    $("loginMsg").textContent = "";
    loginView(true);
    showMsg("تم تسجيل الخروج.");
  }
  // Bind controls with addEventListener: Helmet CSP blocks inline event handlers.
  $("masterLoginButton").addEventListener("click", loginMaster);
  $("masterLoginPassword").addEventListener("keydown", event => {
    if (event.key === "Enter") loginMaster();
  });
  $("newPass").addEventListener("input", event => checkStrength(event.target.value));
  $("logoutMasterButton").addEventListener("click", logoutMaster);
  $("maintClientToggle").addEventListener("change", () => toggleMaintenanceState("client"));
  $("maintResellerToggle").addEventListener("change", () => toggleMaintenanceState("reseller"));
  $("oldPassEye").addEventListener("click", event => toggleVisibility("oldPass", event.currentTarget));
  $("newPassEye").addEventListener("click", event => toggleVisibility("newPass", event.currentTarget));
  $("submitBtn").addEventListener("click", changeAdminPassword);
  $("addResellerBtn").addEventListener("click", addReseller);
  $("chargeAddBtn").addEventListener("click", () => chargeBalance("add"));
  $("chargeDeductBtn").addEventListener("click", () => chargeBalance("deduct"));
  $("updatePriceBtn").addEventListener("click", updatePrice);
  $("adminGenerateKeysBtn").addEventListener("click", generateAdminKeys);
  $("copyGeneratedKeysBtn").addEventListener("click", async () => {
    const text = $("adminGeneratedKeys").textContent.trim();
    if (!text) return showMsg("لا توجد مفاتيح لنسخها.", "var(--danger-red)");
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const copied = document.execCommand("copy");
        area.remove();
        if (!copied) throw new Error("copy failed");
      }
      showMsg("تم نسخ جميع المفاتيح.", "var(--success-green)");
    } catch (error) {
      showMsg("تعذر النسخ تلقائياً. اضغط مطولاً على المفاتيح لنسخها.", "var(--danger-red)");
    }
  });
  $("deleteSelectedResellersBtn").addEventListener("click", deleteSelectedResellers);
  $("deleteAllSystemKeysBtn").addEventListener("click", deleteAllKeys);
  $("refreshSecurityBtn").addEventListener("click", loadSecurityData);
  $("createSecurityBackupBtn").addEventListener("click", createSecurityBackup);
  $("refreshAttackLogsBtn").addEventListener("click", loadSecurityData);
  $("securityManualBanBtn").addEventListener("click", async () => {
    const ip = $("securityManualBanIp").value.trim();
    const reason = $("securityManualBanReason").value.trim() || "حظر إداري";
    if (!ip) { showMsg("أدخل عنوان IP أولاً.", "var(--danger-red)"); return; }
    if (!confirm("تأكيد حظر " + ip + " من الموقع ولوحات الإدارة؟")) return;
    try {
      await api("/api/security/ban", { method:"POST", body:JSON.stringify({ip,reason}) });
      $("securityManualBanIp").value = "";
      $("securityManualBanReason").value = "";
      showMsg("تم حظر عنوان IP.", "var(--success-green)");
      await loadSecurityData();
    } catch(error) {
      showMsg("تعذر الحظر: " + error.message, "var(--danger-red)");
    }
  });

  $("selectAllResellers").addEventListener("change", e => document.querySelectorAll(".reseller-cb").forEach(cb => cb.checked=e.target.checked));
  document.addEventListener("click", event => {
    const securityEl = event.target.closest("[data-security-act]");
    if (securityEl) {
      securityAction(securityEl.dataset.securityAct, securityEl.dataset.id);
      return;
    }
    const el=event.target.closest("[data-admin-act]");
    if(el) adminAction(el.dataset.adminAct,el.dataset.id,el);
  });
  window.loginMaster = loginMaster;
  window.loadMasterControl = loadMasterControl;
  window.toggleMaintenanceState = toggleMaintenanceState;
  window.checkStrength = checkStrength;
  window.toggleVisibility = toggleVisibility;
  window.changeAdminPassword = changeAdminPassword;
  window.logoutMaster = logoutMaster;
})();