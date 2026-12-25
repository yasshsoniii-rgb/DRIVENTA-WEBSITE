(() => {
  const { url, publishableKey } = window.DRIVENTA_SUPABASE;
  const sb = window.supabase.createClient(url, publishableKey);
  const i18n = window.DRIVENTA_I18N;

  const langBar = document.getElementById("lang-bar");
  const prefLangSelect = document.getElementById("pref-lang");
  const tabSignIn = document.getElementById("tab-signin");
  const tabSignUp = document.getElementById("tab-signup");
  const signupFields = document.getElementById("signup-fields");
  const form = document.getElementById("auth-form");
  const submitBtn = document.getElementById("submit-btn");
  const alertBox = document.getElementById("auth-alert");

  const fullNameInput = document.getElementById("full-name");
  const phoneInput = document.getElementById("phone");
  const emailInput = document.getElementById("email");
  const passwordInput = document.getElementById("password");

  let mode = "signin";

  function showAlert(msg, type = "error") {
    alertBox.textContent = msg;
    alertBox.className = `alert is-visible ${type === "success" ? "is-success" : "is-error"}`;
  }

  function clearAlert() {
    alertBox.className = "alert";
    alertBox.textContent = "";
  }

  function renderLanguageControls() {
    const active = i18n.getLang();
    langBar.innerHTML = "";
    prefLangSelect.innerHTML = "";

    for (const lang of i18n.languages) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `lang-pill ${lang.code === active ? "is-active" : ""}`;
      btn.textContent = lang.native;
      btn.addEventListener("click", () => {
        i18n.setLang(lang.code);
        renderLanguageControls();
        applyTranslations();
      });
      langBar.appendChild(btn);

      const opt = document.createElement("option");
      opt.value = lang.code;
      opt.textContent = `${lang.native} (${lang.label})`;
      if (lang.code === active) opt.selected = true;
      prefLangSelect.appendChild(opt);
    }
  }

  function applyTranslations() {
    document.getElementById("t-brandSub").textContent = i18n.t("brandSub");
    tabSignIn.textContent = i18n.t("signInTab");
    tabSignUp.textContent = i18n.t("signUpTab");
    document.getElementById("t-fullName").textContent = i18n.t("fullName");
    fullNameInput.placeholder = i18n.t("fullNamePh");
    document.getElementById("t-phone").textContent = i18n.t("phone");
    phoneInput.placeholder = i18n.t("phonePh");
    document.getElementById("t-preferredLang").textContent = i18n.t("preferredLang");
    document.getElementById("t-email").textContent = i18n.t("email");
    emailInput.placeholder = i18n.t("emailPh");
    document.getElementById("t-password").textContent = i18n.t("password");
    passwordInput.placeholder = i18n.t("passwordPh");
    document.getElementById("t-backToDrone").textContent = i18n.t("backToDrone");
    submitBtn.textContent = mode === "signin" ? i18n.t("signInBtn") : i18n.t("signUpBtn");
  }

  function setMode(nextMode) {
    mode = nextMode;
    clearAlert();
    tabSignIn.classList.toggle("is-active", mode === "signin");
    tabSignUp.classList.toggle("is-active", mode === "signup");
    signupFields.style.display = mode === "signup" ? "flex" : "none";
    fullNameInput.required = mode === "signup";
    passwordInput.autocomplete = mode === "signin" ? "current-password" : "new-password";
    applyTranslations();
  }

  tabSignIn.addEventListener("click", () => setMode("signin"));
  tabSignUp.addEventListener("click", () => setMode("signup"));

  prefLangSelect.addEventListener("change", (e) => {
    i18n.setLang(e.target.value);
    renderLanguageControls();
    applyTranslations();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlert();
    submitBtn.disabled = true;
    submitBtn.textContent = i18n.t("loading");

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    try {
      if (mode === "signup") {
        const preferred_language = prefLangSelect.value || i18n.getLang();
        i18n.setLang(preferred_language);

        const { data, error } = await sb.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: fullNameInput.value.trim(),
              phone: phoneInput.value.trim(),
              preferred_language,
            },
          },
        });

        if (error) throw error;

        if (data.session) {
          showAlert(i18n.t("signUpSuccess"), "success");
          window.location.href = "dashboard.html";
          return;
        }
        showAlert(i18n.t("checkEmail"), "success");
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        showAlert(i18n.t("signInSuccess"), "success");
        window.location.href = "dashboard.html";
        return;
      }
    } catch (err) {
      showAlert(err.message || "Authentication failed", "error");
    } finally {
      submitBtn.disabled = false;
      applyTranslations();
    }
  });

  // Redirect immediately if already signed in
  sb.auth.getSession().then(({ data }) => {
    if (data?.session) {
      window.location.href = "dashboard.html";
    }
  });

  renderLanguageControls();
  applyTranslations();
})();
