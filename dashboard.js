(() => {
  const { url, publishableKey } = window.DRIVENTA_SUPABASE;
  const sb = window.supabase.createClient(url, publishableKey);
  const i18n = window.DRIVENTA_I18N;

  const langBar = document.getElementById("lang-bar");
  const profLang = document.getElementById("prof-lang");
  const profName = document.getElementById("prof-name");
  const profPhone = document.getElementById("prof-phone");
  const profileForm = document.getElementById("profile-form");

  const recordForm = document.getElementById("record-form");
  const recId = document.getElementById("rec-id");
  const recTitle = document.getElementById("rec-title");
  const recCategory = document.getElementById("rec-category");
  const recStatus = document.getElementById("rec-status");
  const recAmount = document.getElementById("rec-amount");
  const recNotes = document.getElementById("rec-notes");
  const recSubmitBtn = document.getElementById("rec-submit-btn");
  const recCancelBtn = document.getElementById("rec-cancel-btn");
  const recordFormTitle = document.getElementById("record-form-title");

  const searchInput = document.getElementById("search-input");
  const filterStatus = document.getElementById("filter-status");
  const recordsList = document.getElementById("records-list");
  const alertBox = document.getElementById("dash-alert");
  const signOutBtn = document.getElementById("signout-btn");

  let currentUser = null;
  let allRecords = [];

  function showAlert(msg, type = "success") {
    alertBox.textContent = msg;
    alertBox.className = `alert is-visible ${type === "error" ? "is-error" : "is-success"}`;
    setTimeout(() => {
      alertBox.className = "alert";
    }, 3500);
  }

  function renderLanguageControls() {
    const active = i18n.getLang();
    langBar.innerHTML = "";
    profLang.innerHTML = "";

    for (const lang of i18n.languages) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `lang-pill ${lang.code === active ? "is-active" : ""}`;
      btn.textContent = lang.native;
      btn.addEventListener("click", async () => {
        i18n.setLang(lang.code);
        renderLanguageControls();
        applyTranslations();
        renderRecords();
        if (currentUser) {
          await sb.from("profiles").update({ preferred_language: lang.code }).eq("id", currentUser.id);
        }
      });
      langBar.appendChild(btn);

      const opt = document.createElement("option");
      opt.value = lang.code;
      opt.textContent = `${lang.native} (${lang.label})`;
      if (lang.code === active) opt.selected = true;
      profLang.appendChild(opt);
    }
  }

  function applyTranslations() {
    document.getElementById("t-dashTitle").textContent = i18n.t("dashTitle");
    document.getElementById("t-backToDrone").textContent = i18n.t("backToDrone");
    signOutBtn.textContent = i18n.t("signOut");

    document.getElementById("t-totalRecords").textContent = i18n.t("totalRecords");
    document.getElementById("t-activeRecords").textContent = i18n.t("activeRecords");
    document.getElementById("t-completedRecords").textContent = i18n.t("completedRecords");
    document.getElementById("t-totalAmount").textContent = i18n.t("totalAmount");

    document.getElementById("t-profileTitle").textContent = i18n.t("profileTitle");
    document.getElementById("t-fullName").textContent = i18n.t("fullName");
    document.getElementById("t-phone").textContent = i18n.t("phone");
    document.getElementById("t-preferredLang").textContent = i18n.t("preferredLang");
    document.getElementById("save-profile-btn").textContent = i18n.t("saveProfile");

    recordFormTitle.textContent = recId.value ? i18n.t("editRecordTitle") : i18n.t("newRecordTitle");
    document.getElementById("t-recTitle").textContent = i18n.t("recTitle");
    recTitle.placeholder = i18n.t("recTitlePh");
    document.getElementById("t-recCategory").textContent = i18n.t("recCategory");
    document.getElementById("t-recStatus").textContent = i18n.t("recStatus");
    document.getElementById("t-recAmount").textContent = i18n.t("recAmount");
    document.getElementById("t-recNotes").textContent = i18n.t("recNotes");
    recNotes.placeholder = i18n.t("recNotesPh");
    recSubmitBtn.textContent = recId.value ? i18n.t("updateBtn") : i18n.t("addBtn");
    recCancelBtn.textContent = i18n.t("cancelBtn");

    document.getElementById("t-recordsListTitle").textContent = i18n.t("recordsListTitle");
    searchInput.placeholder = i18n.t("searchPh");

    // Translate dropdown options
    const catMap = { general: "catGeneral", delivery: "catDelivery", inventory: "catInventory", finance: "catFinance" };
    for (const opt of recCategory.options) opt.textContent = i18n.t(catMap[opt.value]);

    const stMap = { active: "statusActive", pending: "statusPending", completed: "statusCompleted", archived: "statusArchived" };
    for (const opt of recStatus.options) opt.textContent = i18n.t(stMap[opt.value]);
    for (const opt of filterStatus.options) {
      opt.textContent = opt.value === "all" ? i18n.t("allStatuses") : i18n.t(stMap[opt.value]);
    }
  }

  function statusLabel(status) {
    const map = { active: "statusActive", pending: "statusPending", completed: "statusCompleted", archived: "statusArchived" };
    return i18n.t(map[status] || "statusActive");
  }

  function categoryLabel(cat) {
    const map = { general: "catGeneral", delivery: "catDelivery", inventory: "catInventory", finance: "catFinance" };
    return i18n.t(map[cat] || "catGeneral");
  }

  function updateStats() {
    document.getElementById("stat-total").textContent = allRecords.length;
    document.getElementById("stat-active").textContent = allRecords.filter((r) => r.status === "active").length;
    document.getElementById("stat-completed").textContent = allRecords.filter((r) => r.status === "completed").length;
    const sum = allRecords.reduce((acc, r) => acc + Number(r.amount || 0), 0);
    document.getElementById("stat-amount").textContent = `₹${sum.toLocaleString("en-IN")}`;
  }

  function renderRecords() {
    const q = searchInput.value.trim().toLowerCase();
    const st = filterStatus.value;

    const filtered = allRecords.filter((r) => {
      const matchStatus = st === "all" || r.status === st;
      const matchQuery =
        !q ||
        r.title.toLowerCase().includes(q) ||
        (r.notes || "").toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q);
      return matchStatus && matchQuery;
    });

    recordsList.innerHTML = "";
    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.style.color = "var(--muted)";
      empty.style.fontSize = "0.9rem";
      empty.textContent = i18n.t("noRecords");
      recordsList.appendChild(empty);
      return;
    }

    for (const rec of filtered) {
      const item = document.createElement("div");
      item.className = "record-item";

      const main = document.createElement("div");
      main.className = "record-main";

      const h4 = document.createElement("h4");
      h4.textContent = rec.title;

      const meta = document.createElement("div");
      meta.className = "record-meta";

      const badge = document.createElement("span");
      badge.className = `badge badge-${rec.status}`;
      badge.textContent = statusLabel(rec.status);

      const cat = document.createElement("span");
      cat.textContent = categoryLabel(rec.category);

      const amt = document.createElement("span");
      amt.textContent = `₹${Number(rec.amount || 0).toLocaleString("en-IN")}`;

      meta.append(badge, cat, amt);

      const notes = document.createElement("p");
      notes.style.fontSize = "0.84rem";
      notes.style.color = "var(--muted)";
      notes.textContent = rec.notes || "";

      main.append(h4, meta, notes);

      const actions = document.createElement("div");
      actions.className = "record-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn-secondary";
      editBtn.textContent = i18n.t("edit");
      editBtn.addEventListener("click", () => startEdit(rec));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn-danger";
      delBtn.textContent = i18n.t("del");
      delBtn.addEventListener("click", () => deleteRecord(rec.id));

      actions.append(editBtn, delBtn);
      item.append(main, actions);
      recordsList.appendChild(item);
    }
  }

  function startEdit(rec) {
    recId.value = rec.id;
    recTitle.value = rec.title;
    recCategory.value = rec.category;
    recStatus.value = rec.status;
    recAmount.value = rec.amount;
    recNotes.value = rec.notes || "";
    recCancelBtn.style.display = "inline-block";
    applyTranslations();
    recTitle.focus();
  }

  function resetRecordForm() {
    recId.value = "";
    recordForm.reset();
    recAmount.value = "0";
    recCancelBtn.style.display = "none";
    applyTranslations();
  }

  async function loadProfileAndRecords() {
    const { data: profile } = await sb
      .from("profiles")
      .select("*")
      .eq("id", currentUser.id)
      .maybeSingle();

    if (profile) {
      profName.value = profile.full_name || "";
      profPhone.value = profile.phone || "";
      if (profile.preferred_language) {
        i18n.setLang(profile.preferred_language);
      }
    }

    renderLanguageControls();
    applyTranslations();
    await fetchRecords();
  }

  async function fetchRecords() {
    const { data, error } = await sb
      .from("user_records")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      showAlert(error.message, "error");
      return;
    }

    allRecords = data || [];
    updateStats();
    renderRecords();
  }

  async function deleteRecord(id) {
    const { error } = await sb.from("user_records").delete().eq("id", id);
    if (error) {
      showAlert(error.message, "error");
      return;
    }
    showAlert(i18n.t("recordDeleted"), "success");
    await fetchRecords();
  }

  profileForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const lang = profLang.value;
    i18n.setLang(lang);

    const { error } = await sb
      .from("profiles")
      .upsert({
        id: currentUser.id,
        email: currentUser.email,
        full_name: profName.value.trim(),
        phone: profPhone.value.trim(),
        preferred_language: lang,
      });

    if (error) {
      showAlert(error.message, "error");
      return;
    }

    renderLanguageControls();
    applyTranslations();
    renderRecords();
    showAlert(i18n.t("profileSaved"), "success");
  });

  recordForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      title: recTitle.value.trim(),
      category: recCategory.value,
      status: recStatus.value,
      amount: Number(recAmount.value || 0),
      notes: recNotes.value.trim(),
      language_code: i18n.getLang(),
    };

    if (recId.value) {
      const { error } = await sb.from("user_records").update(payload).eq("id", recId.value);
      if (error) {
        showAlert(error.message, "error");
        return;
      }
      showAlert(i18n.t("recordUpdated"), "success");
    } else {
      const { error } = await sb.from("user_records").insert(payload);
      if (error) {
        showAlert(error.message, "error");
        return;
      }
      showAlert(i18n.t("recordAdded"), "success");
    }

    resetRecordForm();
    await fetchRecords();
  });

  recCancelBtn.addEventListener("click", resetRecordForm);
  searchInput.addEventListener("input", renderRecords);
  filterStatus.addEventListener("change", renderRecords);

  signOutBtn.addEventListener("click", async () => {
    await sb.auth.signOut();
    window.location.href = "auth.html";
  });

  // Boot: require authenticated session
  sb.auth.getUser().then(({ data, error }) => {
    if (error || !data?.user) {
      window.location.href = "auth.html";
      return;
    }
    currentUser = data.user;
    loadProfileAndRecords();
  });
})();
