(() => {
  const $ = (id) => document.getElementById(id);
  const key = "timevault.goals.v1";
  let raw,
    list = [],
    tab = "active",
    editing,
    lang = navigator.language.startsWith("ar") ? "ar" : "en";
  try {
    const pref =
      localStorage.getItem("timevault.language") ||
      localStorage.getItem("tv3.lang");
    if (["en", "ar"].includes(pref)) lang = pref;
    raw = localStorage.getItem(key);
    list = Goals.read(raw);
  } catch {
    $("create").disabled = true;
  }
  const t = (k) => labels[k][lang === "ar" ? 1 : 0];
  function warn() {
    $("error").hidden = false;
    $("error").textContent = t("invalid");
  }
  function element(parent, tag, text = "", cls = "") {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    parent.append(el);
    return el;
  }
  const dateText = (d) =>
    new Intl.DateTimeFormat(lang + "-u-ca-gregory", {
      dateStyle: "medium",
    }).format(d);
  const coin = (g) => Goals.cryptoUnits.includes(g.unit);
  function meter(card, unit, saved, target, name) {
    const line = element(card, "div", "", "row");
    const amount = element(
      line,
      "bdi",
      Goals.format(saved, unit) + " " + unit,
      "amount",
    );
    amount.dir = "ltr";
    if (!target) return;
    const percent = Goals.progress(saved, target);
    element(line, "b", percent + "%");
    const bar = element(card, "progress");
    bar.max = 100;
    bar.value = percent;
    bar.setAttribute("aria-label", name);
    const sub = element(card, "small");
    sub.append(t("target") + " ");
    element(sub, "bdi", Goals.format(target, unit) + " " + unit).dir = "ltr";
    if (saved < target) {
      sub.append(" · " + t("left") + " ");
      element(sub, "bdi", Goals.format(target - saved, unit) + " " + unit).dir =
        "ltr";
    } else card.classList.add("done");
  }
  function goalCard(g) {
    const card = element($("cards"), "article");
    const head = element(card, "div", "", "row");
    element(head, "h2", g.name).dir = "auto";
    const btn = element(head, "button", t("edit"));
    btn.onclick = () => openGoal(g);
    const saved = Goals.amount(g.saved, g.unit),
      target = Goals.amount(g.target, g.unit);
    meter(card, g.unit, saved, target, g.name);
    const days = Goals.remaining(g.date);
    const when =
      saved >= target
        ? t("done")
        : !g.date
          ? t("noDate")
          : days < 0
            ? t("past")
            : days === 0
              ? t("today")
              : t("days") + " · " + days;
    const row = element(card, "div", "", "row");
    row.style.marginTop = "16px";
    element(row, "span", when, "badge");
    if (g.date) element(row, "small", dateText(new Date(g.date + "T12:00:00")));
  }
  // Read the old cache only. Never infer a live balance or combine snapshots with manual goals.
  function snapshots() {
    let heading = false;
    for (const k of Object.keys(localStorage)) {
      if (!/^tv3\.(locks|cache)\.0x[a-f0-9]{40}$/i.test(k)) continue;
      const wallet = k.split(".")[2];
      if (
        k.startsWith("tv3.cache.") &&
        localStorage.getItem("tv3.locks." + wallet) !== null
      )
        continue;
      try {
        const cache =
          JSON.parse(localStorage.getItem("tv3.cache." + wallet)) || {};
        const locks =
          JSON.parse(localStorage.getItem("tv3.locks." + wallet)) ?? cache.l;
        const hidden =
          JSON.parse(localStorage.getItem("tv3.hidden." + wallet)) || [];
        for (const entry of locks) {
          const addr = entry.addr.toLowerCase();
          if (hidden.includes(addr)) continue;
          if (!heading) {
            element($("cards"), "h2", t("locks"));
            element($("cards"), "p", t("stale") + " " + t("hidden"));
            heading = true;
          }
          const card = element($("cards"), "article");
          const l = cache.l?.find((x) => x.addr.toLowerCase() === addr);
          element(
            card,
            "h2",
            entry.name || l?.name || addr.slice(0, 8) + "…" + addr.slice(-6),
          );
          element(card, "p", addr).dir = "ltr";
          if (
            !l ||
            !["USDC", "USDT"].includes(l.sym) ||
            !/^\d+$/.test(l.balance)
          ) {
            element(card, "p", t("unknown"));
            continue;
          }
          meter(
            card,
            l.sym,
            BigInt(l.balance),
            l.kind === "goal" ? BigInt(l.goal) : null,
            l.sym,
          );
          if (l.releaseTime)
            element(
              card,
              "p",
              t("release") + " · " + dateText(new Date(l.releaseTime * 1000)),
            );
          if (cache.t)
            element(
              card,
              "small",
              t("asOf") + " · " + new Date(cache.t).toLocaleString(lang),
            );
        }
      } catch {
        warn();
      }
    }
  }
  function render() {
    const ar = lang === "ar";
    document.documentElement.lang = lang;
    document.documentElement.dir = ar ? "rtl" : "ltr";
    $("language").textContent = ar ? "English" : "العربية";
    document
      .querySelectorAll("[data-t]")
      .forEach((el) => (el.textContent = t(el.dataset.t)));
    if ($("create").disabled) warn();
    const active = list.filter((g) => !g.archived);
    const done = active.filter(
      (g) => Goals.amount(g.saved, g.unit) >= Goals.amount(g.target, g.unit),
    );
    $("score").textContent = active.length
      ? done.length + " / " + active.length
      : t("first");
    $("score").dir = "ltr";
    $("score").style.textAlign = ar ? "right" : "left";
    $("summary").textContent = t(active.length ? "count" : "hint");
    for (const id of ["active", "crypto", "archive"])
      $(id).setAttribute("aria-pressed", id === tab);
    $("cards").replaceChildren();
    if (tab === "crypto") element($("cards"), "aside", t("manual"));
    if (tab === "active" && !list.length && !$("create").disabled) {
      try {
        const prior = localStorage.getItem("tv3.my.goal");
        if (prior && Goals.amount(prior, "USD") > 0n) {
          const use = element(
            $("cards"),
            "button",
            t("previous") + " · " + prior,
          );
          use.onclick = () => {
            openGoal();
            $("target").value = prior;
            const date = localStorage.getItem("tv3.my.backup");
            if (Number.isFinite(Goals.remaining(date))) $("date").value = date;
          };
        }
      } catch {
        warn();
      }
    }
    const visible =
      tab === "archive"
        ? list.filter((g) => g.archived)
        : active.filter((g) => tab === "active" || coin(g));
    visible.forEach(goalCard);
    if (tab === "crypto")
      try {
        snapshots();
      } catch {
        warn();
      }
    if (!$("cards").querySelector("article")) {
      const empty = element($("cards"), "article", "", "empty");
      element(empty, "h2", t(tab === "archive" ? "none" : "empty"));
      if (tab !== "archive") element(empty, "p", t("start"));
    }
  }
  function openGoal(g) {
    editing = g;
    $("heading").textContent = t(g ? "editGoal" : "newGoal");
    $("close").setAttribute("aria-label", t("close"));
    $("title").value = g?.name || "";
    $("unit").replaceChildren();
    const options =
      tab === "crypto" ? Goals.cryptoUnits : Object.keys(Goals.units);
    options.forEach((unit) => $("unit").add(new Option(unit, unit)));
    $("unit").value = g?.unit || options[0];
    $("unit").disabled = !!g;
    $("target").value = g?.target || "";
    $("saved").value = g?.saved || "0";
    $("date").value = g?.date || "";
    $("toggle").hidden = !g;
    $("toggle").textContent = t(g?.archived ? "restore" : "hide");
    $("problem").textContent = "";
    $("editor").showModal();
  }
  function commit(goal) {
    const next = editing
      ? list.map((g) => (g.id === goal.id ? goal : g))
      : [...list, goal];
    const data = JSON.stringify(next);
    try {
      Goals.read(data);
      if (localStorage.getItem(key) !== raw) {
        $("problem").textContent = t("changed");
        return;
      }
      localStorage.setItem(key, data);
    } catch {
      $("problem").textContent = t("failed");
      return;
    }
    list = next;
    raw = data;
    if (!goal.archived && tab === "archive") tab = "active";
    $("editor").close();
    render();
  }
  $("form").onsubmit = (e) => {
    e.preventDefault();
    const unit = $("unit").value,
      name = $("title").value.trim();
    const target = Goals.amount($("target").value, unit),
      saved = Goals.amount($("saved").value, unit);
    if (!name || !target || saved === null) {
      $("problem").textContent = t("bad") + " " + Goals.units[unit];
      return;
    }
    commit({
      ...editing,
      id: editing?.id || crypto.randomUUID(),
      name,
      unit,
      target: Goals.format(target, unit),
      saved: Goals.format(saved, unit),
      date: $("date").value,
      archived: editing?.archived || false,
    });
  };
  $("toggle").onclick = () =>
    commit({ ...editing, archived: !editing.archived });
  $("create").onclick = () => openGoal();
  $("close").onclick = () => $("editor").close();
  $("language").onclick = () => {
    lang = lang === "ar" ? "en" : "ar";
    try {
      localStorage.setItem("timevault.language", lang);
    } catch {
      warn();
    }
    render();
  };
  for (const id of ["active", "crypto", "archive"])
    $(id).onclick = () => {
      tab = id;
      render();
    };
  $("backup").onclick = () => {
    try {
      const data = {
        version: 1,
        goals: Goals.read(localStorage.getItem(key)),
        legacy: {},
      };
      for (const k of Object.keys(localStorage))
        if (/^tv3\.(locks\.|cache\.|hidden\.|my\.(goal|backup)$)/.test(k))
          data.legacy[k] = localStorage.getItem(k);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      a.download = "timevault-savings.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      warn();
    }
  };
  window.addEventListener("storage", (e) => {
    if (e.key === key || e.key === null) {
      try {
        const next = localStorage.getItem(key);
        if (!$("editor").open) {
          list = Goals.read(next);
          raw = next;
          render();
        }
      } catch {
        warn();
      }
    }
  });
  render();
  let today = new Date().toDateString();
  setInterval(() => {
    if (!$("editor").open && today !== new Date().toDateString()) {
      today = new Date().toDateString();
      render();
    }
  }, 60000);
})();
