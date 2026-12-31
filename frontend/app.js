(() => {
  const roles = {
    client: { name: "Maya Chen", title: "Independent founder", icon: "✳", nav: [["home","⌂","Overview"],["brief","▤","Create / update brief"],["matches","◇","Find freelancers"],["requests","↙","Requests"],["projects","▦","Your projects"],["messages","◌","Messages"]] },
    freelancer: { name: "Alex Rivera", title: "Product designer", icon: "◈", nav: [["description","◎","Description"],["requests","↙","Client requests"],["roadmap","↗","Roadmap"],["projects","▦","Your projects"],["messages","◌","Messages"],["submit","↑","Submit project"]] },
    admin: { name: "Jordan Lee", title: "Workspace admin", icon: "⌘", nav: [["admin","▦","Overview"],["verification","✓","Freelancer requests"]] }
  };
  const api = UnvagueAPI.call;
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem("unvague-preferences") || "{}") || {}; } catch { /* Ignore obsolete browser preferences. */ }
  const state = {
    role: null, theme: localStorage.getItem("theme") || "dark",
    language: localStorage.getItem("workspaceLanguage") || "en",
    route: "home", projects: [], requests: [], chatRequests: [],
    verifications: [], reviews: [], messages: [], brief: null,
    portfolio: { role: "Freelancer", bio: "", skills: "", project: "" },
    ...stored
  };
  let freelancerCatalog = [];
  let actor;
  let selectedRole = "client";
  let selectedProject = state.selectedProject;
  let selectedConversation = null;
  let attachedFiles = [];
  let recognition;
  let recording = false;
  let busy = false;
  const requestedRole = new URLSearchParams(window.location.search).get("role");
  const entryRole = ["client", "freelancer", "admin"].includes(requestedRole) ? requestedRole : null;
  const list = value => String(value || "").split(/[,\n]+/).map(x => x.trim()).filter(Boolean);
  const actorName = () => actor.role === "freelancer" ? freelancerCatalog.find(p=>p.id===actor.id)?.name || actor.name : actor.name;
  const label = (name, id) => id === actor.id ? actorName() : freelancerCatalog.find(p=>p.id===id)?.name || name || id;
  const statusLabel = status => ({pending:"Pending", accepted:"Accepted", declined:"Declined", active:"In progress", review:"Awaiting approval", completed:"Completed", approved:"Verified", rejected:"Rejected", cancelled:"Cancelled"})[status] || status;
  const dateOnly = value => value?.slice(0, 10) || "";
  const dateInput = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : "";
  function persist() {
    localStorage.setItem("unvague-preferences", JSON.stringify({
      theme: state.theme, language: state.language, matchSort: state.matchSort,
      currency: state.currency, adminMonth: state.adminMonth, adminRoleFilter: state.adminRoleFilter
    }));
    localStorage.setItem("theme", state.theme);
  }
  function briefModel(b) {
    const d = b.structured_brief;
    const normalized = String(d.budget ?? "").replace(/[०-९૦-૯]/gu, digit=>String(digit.codePointAt(0)-(digit.codePointAt(0)>=0x0ae6?0x0ae6:0x0966)));
    const amounts = [...normalized.matchAll(/\d[\d,]*(?:\.\d+)?[kK]?/g)];
    const amount = amounts.length === 1 ? String(Number(amounts[0][0].replace(/[,kK]/g,""))*(/[kK]$/.test(amounts[0][0])?1000:1)) : "";
    const currency = typeof d.budget === "string" ? (/INR|₹|rupees/i.test(d.budget) ? "INR" : /USD|\$/i.test(d.budget) ? "USD" : /EUR|€/i.test(d.budget) ? "EUR" : /GBP|£/i.test(d.budget) ? "GBP" : state.currency || "INR") : state.currency || "INR";
    state.currency = currency;
    return { id:b.id, version:b.version, original:b.original_request, readiness:b.readiness_score, questions:b.questions || [],
      title:d.projectName || "", summary:d.description || "", category:d.category || "", skills:d.skills.join(", "),
      deliverables:d.deliverables.join("\n"), deadline:dateInput(d.deadline), budget:amount, currency,
      timelineWeeks:String(d.duration || "").match(/\d+(?=\s*weeks?)/i)?.[0] || "",
      hasReferences:d.references.includes("No") ? "No" : d.references.length ? "Yes" : "",
      contentReady:["Yes","No"].includes(d.contentReadiness) ? d.contentReadiness : "",
      scopeLevel:d.scopeClarity === "clear" ? "Mostly clear" : d.scopeClarity || "",
      rawDeadline:d.deadline, rawDuration:d.duration, rawReferences:d.references, rawContent:d.contentReadiness, rawBudget:d.budget,
      score:b.completeness.score
    };
  }
  function profileModel(p) {
    return {id:p.id,name:p.fullName,title:p.professionalRole || p.bio,location:p.location,rating:p.rating,rate:p.hourlyRate,
      currency:p.currency,skills:p.skills,matched:[],raw:p};
  }
  function projectModel(p) {
    return {...p, client:label(p.clientName,p.clientId), freelancer:label(p.freelancer || p.freelancerName,p.freelancerId),
      status:statusLabel(p.status), budget:p.amount, deadline:p.endDate, startedAt:p.startDate, completedAt:dateOnly(p.completedAt),
      paid:p.paymentStatus === "paid", deliveryLink:p.delivery?.link || "", deliveryNote:p.delivery?.note || "",
      stages:p.milestones.map(m=>({id:m.id,name:m.title,progress:m.completed?100:0,deadline:m.targetDate}))};
  }
  function requestModel(r) {
    const p = state.projects.find(p=>p.id===r.projectId);
    return {...r, title:r.projectName, project:r.projectName, client:label(r.clientName,r.clientId),
      freelancer:label(r.freelancerName,r.freelancerId), budget:r.amount, deadline:r.endDate,
      skills:(r.deliverables || []).join(", "), status:p?.paid?"Confirmed":statusLabel(r.status),
      paymentStatus:p?.paid?"Paid":"Not paid", clientAccepted:true, freelancerAccepted:r.status==="accepted"};
  }
  async function matchProfiles() {
    if (!state.brief || state.role !== "client") return;
    const rows = await api("/freelancers/matches","POST",{briefId:state.brief.id, sort:state.matchSort || "match", availableOnly:true});
    freelancerCatalog = rows.map(row=>({...profileModel(row.profile),score:row.score,matched:row.profile.skills.filter(skill=>list(state.brief.skills).some(x=>x.toLowerCase()===skill.toLowerCase()))}));
  }
  async function refresh() {
    const profiles = await api("/freelancers");
    freelancerCatalog = profiles.map(profileModel);
    state.notifications = await api("/notifications");
    state.projects = []; state.requests = []; state.chatRequests = []; state.reviews = []; state.messages = []; state.verifications = [];
    if (state.role === "admin") {
      const month=state.adminMonth || new Date().toISOString().slice(0,7);
      const role=(state.adminRoleFilter || "All").toLowerCase();
      state.admin = await api("/admin/overview?month="+month+"&role="+role);
      state.verifications = await api("/admin/verifications");
    } else {
      state.projects = (await api("/projects")).map(projectModel);
      const requests = (await api("/requests")).map(requestModel);
      state.requests = requests.filter(r=>r.type==="project");
      state.chatRequests = requests.filter(r=>r.type==="chat");
      state.project = state.projects.find(p=>p.id===selectedProject) || state.projects[0] || {id:"",stages:[],progress:0};
      selectedProject = state.project.id;
      const ratings = await Promise.all(state.projects.filter(p=>p.status==="Completed").map(async p=>({p,r:await api("/projects/"+p.id+"/rating")})));
      state.hours=await api("/hours");
      state.reviews = ratings.filter(({r})=>r).map(({p,r})=>({project:p.name,projectId:p.id,name:p.client,freelancer:p.freelancer,rating:r.score,text:r.comment}));
      if (state.route==="messages") {
        const chats=state.chatRequests.filter(r=>r.status==="Accepted");
        const chat=chats.find(r=>r.id===selectedConversation)||chats[0];
        if(chat) {
          selectedConversation=chat.id;
          state.messages=(await api("/messages/"+chat.briefId+"?freelancerId="+encodeURIComponent(chat.freelancerId))).map(m=>({chatId:chat.id,from:m.senderId===actor.id?actorName():(state.role==="client"?chat.freelancer:chat.client),text:m.message,time:new Date(m.createdAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}));
        }
      }
      if (state.role === "client") {
        const briefs=await api("/briefs");
        state.brief=briefs.length?briefModel(await api("/briefs/"+briefs[0].id)):null;
        if(state.route==="matches") await matchProfiles();
      } else {
        const own=profiles.find(p=>p.id===actor.id);
        if(own) {
          state.portfolio={role:own.professionalRole || "Freelancer",bio:own.bio,skills:own.skills.join(", "),project:own.portfolio[0] || ""};
          state.portfolioEdited=true;
          state.currency=own.currency;
        }
        state.verifications=await api("/verifications");
      }
    }
    state.verifications=state.verifications.map(v=>({...v,name:profiles.find(p=>p.id===v.freelancerId)?.fullName || v.freelancerId,role:"Freelancer",status:v.status==="pending"?"Pending review":statusLabel(v.status),resumeSelected:v.documents.includes("resume"),identitySelected:v.documents.includes("identity_document"),submittedAt:v.createdAt}));
  }
  async function run(task, message) {
    if(busy) return;
    busy=true;
    const app = document.getElementById("app");
    const buttons = [...app.querySelectorAll("button:not(:disabled)")];
    app.setAttribute("aria-busy", "true");
    buttons.forEach(button => { button.disabled = true; });
    try {
      await task();
      await refresh();
      persist(); render();
      if(message) toast(message);
    } catch(error) {
      toast(error.message || "Backend request failed. Try again.");
    } finally {
      buttons.forEach(button => { if(button.isConnected) button.disabled = false; });
      app.removeAttribute("aria-busy");
      busy=false;
    }
  }
  function renderPreservingEdits() {
    const values = Array.from(document.querySelectorAll("#app input:not([type=file]):not([data-language]), #app textarea, #app select:not([data-language])"))
      .filter(field => field.id)
      .map(field => ({ id:field.id, value:field.value, checked:field.checked }));
    render();
    values.forEach(saved => {
      const field = document.getElementById(saved.id);
      if (!field) return;
      field.value = saved.value;
      if ("checked" in field) field.checked = saved.checked;
    });
  }
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
  const tr = value => window.BriefReadyI18n.translate(value, state.language);
  const initials = value => String(value || "U").split(/\s+/).slice(0,2).map(part => part[0] || "").join("").toUpperCase();
  const fmtDate = value => value ? new Intl.DateTimeFormat(({ en:"en-US", hi:"hi-IN", gu:"gu-IN", mr:"mr-IN" })[state.language] || "en-US", { month:"short", day:"numeric" }).format(new Date(`${value}T12:00:00`)) : tr("Not set");
  function toast(message) {
    let region = document.querySelector(".toast-region");
    if (!region) { region = document.createElement("div"); region.className = "toast-region"; region.setAttribute("role","status"); document.body.append(region); }
    const item = document.createElement("div");
    item.className = "toast";
    item.textContent = tr(message);
    region.replaceChildren(item);
    setTimeout(() => item.remove(), 3400);
  }
  function setRoute(route) {
    run(async()=>{ state.route=route; }, "");
    window.scrollTo({top:0,behavior:"smooth"});
  }
  async function setRole(role) {
    try {
      const settings=await UnvagueAPI.settings();
      if(settings.storage==="supabase" && !UnvagueAPI.hasSession()) { location.replace("login.html"); return; }
      actor=await UnvagueAPI.enter(settings.storage==="local"?role:undefined);
      state.role=actor.role;
      selectedRole=actor.role;
      state.route=actor.role==="admin"?"admin":actor.role==="freelancer"?"description":"home";
      await refresh();
      persist(); render();
    } catch(error) {
      document.getElementById("app").textContent=error.message+" — return to the login page and try again.";
    }
  }
  function person() {
    return {...roles[state.role],name:actorName(),title:state.role==="freelancer"?state.portfolio.role:roles[state.role].title};
  }
  function allProjects() { return state.projects; }
  function visibleProjects() { return allProjects(); }
  function projectById(id) { return allProjects().find(project=>project.id===id); }
  function notificationItems() {
    return (state.notifications || []).slice(0,8).map(n=>({title:n.message,status:n.read?"Read":"New",detail:n.type,date:n.createdAt}));
  }
  function notificationPanel() {
    const items = notificationItems();
    return `<div class="notification-popover" id="notification-popover" hidden><div class="popover-heading"><strong>${tr("Notifications")}</strong><span>${items.length}</span></div>${items.length ? items.map(item => `<div class="notification-item"><span class="notification-dot"></span><span><strong>${esc(item.title)} · ${esc(item.status)}</strong><small>${esc(item.detail)}${item.date ? ` · ${esc(fmtDate(item.date.slice(0,10)))}` : ""}</small></span></div>`).join("") : `<div class="empty-state">${tr("No notifications yet.")}</div>`}</div>`;
  }
  function titleFor(route) {
    for (const [key, item] of Object.entries(roles)) {
      const found = item.nav.find(entry => entry[0] === route);
      if (found && key === state.role) return found[2];
    }
    return route === "brief" ? "Project brief" : route === "settings" ? "Profile & settings" : "Overview";
  }
  function navItem(route, icon, label) {
    return `<button class="nav-item ${state.route === route ? "active" : ""}" data-route="${route}"><span class="nav-icon">${icon}</span>${esc(label)}</button>`;
  }
  function header() {
    const who = person();
    return `<header class="topbar"><a class="brand" href="index.html" aria-label="Unvague home"><unvague-logo></unvague-logo></a><div class="top-actions"><button class="icon-button mobile-menu" data-action="mobile-menu" aria-label="Toggle navigation">☰</button><div class="control-wrap notification-wrap"><button class="top-button notification-trigger" data-action="notifications" aria-haspopup="true" aria-expanded="false" aria-label="${tr("Notifications")}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"></path></svg><span class="notification-label">${tr("Notifications")}</span><span class="notification-count">${notificationItems().length}</span></button>${notificationPanel()}</div>${globalControls()}<button class="avatar" data-action="logout" aria-label="Switch role or sign out" title="Switch role or sign out"><span>${esc(initials(who.name))}</span></button></div></header>`;
  }
  function globalControls() {
    return `<div class="global-controls"><div class="control-wrap"><button class="top-button theme-trigger" data-action="theme-menu" aria-haspopup="true" aria-expanded="false"><span aria-hidden="true">◐</span> ${tr("Change mode")} <span aria-hidden="true">⌄</span></button><div class="control-popover" id="theme-popover" hidden><p class="eyebrow">${tr("Choose a mode")}</p><button class="theme-option ${state.theme === "dark" ? "selected" : ""}" data-theme="dark"><span>◐</span> ${tr("Dark mode")} ${state.theme === "dark" ? "<span>✓</span>" : ""}</button><button class="theme-option ${state.theme === "light" ? "selected" : ""}" data-theme="light"><span>☼</span> ${tr("Light mode")} ${state.theme === "light" ? "<span>✓</span>" : ""}</button></div></div><label class="sr-only" for="language-select">Language</label><select class="language-select" id="language-select" data-language aria-label="Language"><option value="en" ${state.language === "en" ? "selected" : ""}>English</option><option value="hi" ${state.language === "hi" ? "selected" : ""}>हिन्दी</option><option value="gu" ${state.language === "gu" ? "selected" : ""}>ગુજરાતી</option><option value="mr" ${state.language === "mr" ? "selected" : ""}>मराठी</option></select></div>`;
  }
  function rails() {
    const who = person();
    const info = roles[state.role];
    const nav = info.nav.map(row => navItem(...row)).join("");
    const right = state.role === "admin" ? "" : `<p class="rail-label">YOUR SPACE</p><button class="right-link" data-route="settings"><span class="avatar">${esc(initials(who.name))}</span> &nbsp; Profile & settings</button>${state.role === "freelancer" ? `<button class="right-link" data-route="portfolio">▣ &nbsp; Portfolio</button>${verificationBlock()}` : `<button class="right-link" data-route="projects">▦ &nbsp; Your projects</button>`}`;
    return `<aside class="left-rail" id="left-rail"><p class="rail-label">${esc(state.role.toUpperCase())} WORKSPACE</p><nav class="nav-list">${nav}</nav><div class="rail-divider"></div><div class="rail-card"><strong>${tr("One clear brief changes everything.")}</strong><p>${tr("Keep the plan honest, editable, and easy to share.")}</p></div></aside><main class="workspace-main">${view()}</main><aside class="right-rail"><div class="right-profile"><span class="avatar">${esc(initials(who.name))}</span><div><div class="profile-name">${esc(who.name)}</div><div class="profile-role">${esc(tr(who.title))}</div></div></div>${right}<div class="demo-note"><strong>${tr("Demo workspace")}</strong><br>${tr("Workspace records are saved by the backend. Payments and verification are simulated.")}</div></aside>`;
  }
  function pageHeader(eyebrow, heading, subtitle, action = "") {
    return `<div class="section-heading"><div><p class="eyebrow">${esc(eyebrow)}</p><h1>${esc(heading)}</h1>${subtitle ? `<p>${esc(subtitle)}</p>` : ""}</div>${action}</div>`;
  }
  function composer() {
    const samples = state.role === "client" ? `<div class="sample-ideas"><span>${tr("Need inspiration?")}</span><button type="button" class="sample-prompt" data-sample-idea="online-store">${tr("Online store")}</button><button type="button" class="sample-prompt" data-sample-idea="mobile-app">${tr("Mobile app")}</button><button type="button" class="sample-prompt" data-sample-idea="brand-website">${tr("Brand website")}</button></div>` : "";
    return `<div class="composer"><textarea id="idea-input" placeholder="${state.role === "client" ? tr("Tell us what you have in mind. It doesn’t need to be perfect yet.") : tr("Describe your idea, project or the work you want to bring to life...")}" aria-label="${tr("Describe your project idea")}"></textarea><div class="file-list" id="file-list">${attachedFiles.map(file => `<span class="file-chip">${esc(file)}</span>`).join("")}</div><div class="composer-bottom"><div class="composer-tools"><label class="icon-button" for="file-picker" title="${tr("Choose project files")}">＋</label><input class="file-input" id="file-picker" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.ppt,.pptx,.txt,.csv,.xlsx,.zip"><button class="icon-button mic-button" data-action="voice" title="${tr("Voice input")}" aria-label="${tr("Voice input")}">${recording ? "■" : `<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="12" rx="3"></rect><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21m-4 0h8"></path></svg>`}<span>${recording ? tr("Stop") : tr("Speak")}</span></button></div><button class="button" data-action="analyze">${tr("Analyze & Send")} <span>↗</span></button></div></div>${samples}<p class="voice-note" id="voice-note">${tr("A first thought is enough. Drafts stay here; browser voice services may process spoken input.")}</p>`;
  }
  function homeView() {
    const brief = state.brief;
    return `<section class="home-view"><p class="eyebrow home-topline">${state.role === "client" ? tr("CLIENT WORKSPACE") : tr("FREELANCER WORKSPACE")} &nbsp;·&nbsp; ${tr("A BETTER START")}</p><h1>${tr("What are you building")}<br>${tr("today?")}</h1><p class="subheading">${state.role === "client" ? tr("Turn your idea into a clear brief, then find the right person to build it.") : tr("Your next project starts with a clearer idea.")}</p>${composer()}${brief ? `<div class="analysis-panel"><p class="eyebrow">${tr("YOUR LATEST DRAFT")} · ${completeness(brief)}% ${tr("COMPLETE")}</p><h3>${esc(brief.title)}</h3><p>${esc(brief.summary)}</p><div class="analysis-tags"><span class="tag">${esc(tr(brief.category))}</span><span class="tag soft">${esc(brief.skills)}</span></div><button class="button small" data-route="brief">${tr("Open & edit full brief")}</button></div>` : ""}</section>`;
  }
  function completeness(brief) {
    if (typeof brief.score === "number") return brief.score;
    const fields = [brief.title, brief.summary, brief.category, brief.skills, brief.deliverables, brief.deadline, brief.budget, brief.timelineWeeks, brief.hasReferences, brief.contentReady, brief.scopeLevel];
    return Math.round(fields.filter(item => item !== undefined && item !== null && String(item).trim() !== "").length / fields.length * 100);
  }
  function updateBriefScore(form) {
    const data = Object.fromEntries(new FormData(form));
    const ring = form.parentElement.querySelector(".completeness-ring");
    if (ring) ring.textContent = `${completeness({ ...state.brief, ...data, score:undefined })}%`;
  }
  function briefView() {
    if (!state.brief) return `${pageHeader("PROJECT BRIEF", "Start with the idea", "Write a few lines on your overview page and we’ll shape a draft together.")}<div class="panel empty-state">No brief yet. Start with a thought — it doesn’t need to be polished.<br><br><button class="button small" data-route="home">Write an idea</button></div>`;
    const b = state.brief; const pct = completeness(b);
    const clarifications = b.questions.length ? '<section class="panel"><h3>Clarification questions</h3><p>Request readiness: '+b.readiness+'%</p>'+b.questions.map(q=>'<form class="clarification-form" data-category="'+esc(q.category)+'"><div class="field"><label>'+esc(q.question)+'<input name="answer" maxlength="500" placeholder="Add your answer" required></label></div><div class="field-actions"><button class="button light small">Save answer</button></div></form>').join("")+'</section>' : "";

    return `${pageHeader("PROJECT BRIEF", "Let’s make the scope clear", "Your original idea stays visible while you fill in the missing pieces.")}<div class="completeness"><div class="completeness-ring">${pct}%</div><div><strong>${tr("Brief completeness")}</strong><div class="row-meta">${tr("Completeness is based on 11 project details.")}</div></div></div><div class="original-idea"><p class="eyebrow">${tr("YOUR IDEA — AS WRITTEN")}</p><p>${esc(b.original)}</p></div><form id="brief-form"><div class="brief-card"><h3>${tr("Project overview")}</h3><div class="form-grid"><div class="field full"><label for="brief-title">${tr("Project name")}</label><input id="brief-title" name="title" value="${esc(b.title)}" required></div><div class="field full"><label for="brief-summary">${tr("What are you building?")}</label><textarea id="brief-summary" name="summary">${esc(b.summary)}</textarea></div><div class="field"><label for="brief-category">${tr("Project category")}</label><input id="brief-category" name="category" value="${esc(b.category)}"></div><div class="field"><label for="brief-skills">${tr("Skills / requirements")}</label><input id="brief-skills" name="skills" value="${esc(b.skills)}"></div><div class="field full"><label for="brief-deliverables">${tr("Expected deliverables")}</label><textarea id="brief-deliverables" name="deliverables" placeholder="${tr("List the main things you want delivered")}">${esc(b.deliverables)}</textarea></div><div class="field"><label for="brief-deadline">${tr("Target deadline")}</label><input id="brief-deadline" type="date" name="deadline" value="${esc(b.deadline)}"></div><div class="field"><label for="brief-budget">${tr("Budget")} (${esc(b.currency)})</label><input id="brief-budget" type="number" inputmode="decimal" min="1" step="any" name="budget" value="${esc(b.budget)}" required></div><div class="field"><label for="brief-currency">Currency</label><select id="brief-currency" name="currency">${["INR","USD","EUR","GBP"].map(c=>"<option "+(c===b.currency?"selected":"")+">"+c+"</option>").join("")}</select></div><div class="field"><label for="brief-weeks">${tr("Estimated duration (weeks)")}</label><input id="brief-weeks" type="number" inputmode="numeric" min="1" step="1" name="timelineWeeks" value="${esc(b.timelineWeeks || "")}"></div><fieldset class="field choice-field"><legend>${tr("Do you have examples or references?")}</legend><label for="references-yes"><input id="references-yes" type="radio" name="hasReferences" value="Yes" ${b.hasReferences === "Yes" ? "checked" : ""}> ${tr("Yes")}</label><label for="references-no"><input id="references-no" type="radio" name="hasReferences" value="No" ${b.hasReferences === "No" ? "checked" : ""}> ${tr("No")}</label></fieldset><fieldset class="field choice-field"><legend>${tr("Are your text, images, or content ready?")}</legend><label for="content-yes"><input id="content-yes" type="radio" name="contentReady" value="Yes" ${b.contentReady === "Yes" ? "checked" : ""}> ${tr("Yes")}</label><label for="content-no"><input id="content-no" type="radio" name="contentReady" value="No" ${b.contentReady === "No" ? "checked" : ""}> ${tr("No")}</label></fieldset><div class="field"><label for="brief-scope">${tr("How clear is your scope?")}</label><select id="brief-scope" name="scopeLevel"><option value="">${tr("Choose one")}</option><option value="Rough idea" ${b.scopeLevel === "Rough idea" ? "selected" : ""}>${tr("Rough idea")}</option><option value="Some details" ${b.scopeLevel === "Some details" ? "selected" : ""}>${tr("Some details")}</option><option value="Mostly clear" ${b.scopeLevel === "Mostly clear" ? "selected" : ""}>${tr("Mostly clear")}</option></select></div></div></div><div class="notice">${tr("Your brief is analyzed and saved by the backend. Review extracted details before sending requests.")}</div><div class="field-actions"><button class="button" type="submit">${tr("Submit brief & find matches")}</button><button class="button light" type="button" data-route="home">${tr("Back to overview")}</button></div></form>${clarifications}`;
  }
  function stageRows(project = state.project) {
    return `<div class="timeline">${project.stages.map((stage, index) => `<div class="stage-row ${stage.progress >= 100 ? "done" : ""}"><div class="stage-dot">${stage.progress >= 100 ? "✓" : index + 1}</div><div><div class="stage-title">${esc(tr(stage.name))}</div><div class="stage-meta">${tr("Target")} ${fmtDate(stage.deadline)} · ${tr(stage.progress >= 100 ? "Complete" : stage.progress ? "In progress" : "Not started")}</div><div class="progress"><span style="width:${Math.max(0,Math.min(100,Number(stage.progress)||0))}%"></span></div></div><div class="stage-percent">${Math.max(0,Math.min(100,Number(stage.progress)||0))}%</div></div>`).join("")}</div>`;
  }
  function roadmapView() {
    const active = visibleProjects().filter(project => project.paid && project.status === "In progress");
    const p = active.find(project => project.id === selectedProject) || active[0] || state.project;
    const activeIds = new Set(active.map(project => project.id));
    const selectedIds = (state.timelineProjectIds || [p.id]).filter(id => activeIds.has(id));
    const picker = `<details class="project-picker" ${state.timelinePickerOpen ? "open" : ""}><summary>${tr("Active projects")} · ${selectedIds.length} ${tr("selected")} ⌄</summary><div class="project-picker-options">${active.map(project => `<label><input type="checkbox" data-timeline-project value="${esc(project.id)}" ${selectedIds.includes(project.id) ? "checked" : ""}> ${esc(project.name)}</label>`).join("") || tr("No active projects yet.")}</div></details>`;
    const visible = selectedIds.map(projectById).filter(Boolean);
    const cards = visible.length ? visible.map(project => `<section class="panel timeline-project"><div class="section-heading"><div><p class="eyebrow">${esc(tr(project.status).toUpperCase())}</p><h3>${esc(project.name)}</h3><p>${tr("Client")} ${esc(project.client)} · ${project.progress}% ${tr("complete")} · ${tr("Due")} ${fmtDate(project.deadline)}</p></div>${state.role === "freelancer" ? `<button class="button small" data-action="select-project" data-project-id="${esc(project.id)}" data-route="submit">${tr("Submit work")} ↗</button>` : ""}</div>${stageRows(project)}</section>`).join("") : `<div class="empty-state">${tr("Select one or more active projects to view their timelines.")}</div>`;
    const editor = state.role === "freelancer" && active.length ? `<form id="stage-form" class="panel"><p class="eyebrow">${tr("UPDATE PROGRESS")}</p><h3>${tr("Keep the timeline current")}</h3><div class="form-grid"><div class="field"><label for="stage-project">${tr("Project")}</label><select id="stage-project" name="projectId">${active.map(project => `<option value="${esc(project.id)}" ${project.id === p.id ? "selected" : ""}>${esc(project.name)}</option>`).join("")}</select></div><div class="field"><label for="stage-select">${tr("Project stage")}</label><select id="stage-select">${p.stages.map((stage,index) => `<option value="${index}">${esc(stage.name)}</option>`).join("")}</select></div><div class="field"><label for="stage-progress">${tr("Completion · %")}</label><input id="stage-progress" type="number" min="0" max="100" step="100" value="${p.stages[0]?.progress ?? 0}"></div><div class="field"><label for="stage-deadline">${tr("Target date")}</label><input id="stage-deadline" type="date" value="${esc(p.stages[0]?.deadline || p.deadline)}"></div><div class="field"><label for="stage-name">${tr("Stage name")}</label><input id="stage-name" value="${esc(p.stages[0]?.name)}" placeholder="${tr("Optional rename")}"></div></div><div class="field-actions"><button class="button small">${tr("Save stage update")}</button><button class="button light small" type="button" data-action="add-stage">${tr("＋ Add a stage")}</button></div></form>` : "";
    return `${pageHeader("SHARED PROJECT PLAN", "Project timelines", "Choose active projects to compare their individual milestones.")}${picker}${cards}${editor}`;
  }
  function projectsView() {
    const visible = visibleProjects();
    const cards = visible.map(project => `<article tabindex="0" role="button" class="project-card project-detail-card" data-route="project-details" data-project-id="${esc(project.id)}"><span class="status ${project.status === "Completed" ? "approved" : project.status === "Awaiting approval" ? "awaiting" : "live"}">${esc(tr(project.status))}</span><h3>${esc(project.name)}</h3><p>${esc(project.description || project.name)}</p><div class="project-meta"><span>${state.role === "client" ? tr("Freelancer") : tr("Client")} · ${esc(state.role === "client" ? project.freelancer : project.client)}</span><span>${project.progress}% ${tr("complete")}</span></div><div class="project-meta"><span>${tr("Paid")} · ${project.paid ? tr("Yes") : tr("No")}</span><span>${tr("Duration")} · ${fmtDate(project.startedAt)} – ${project.completedAt ? fmtDate(project.completedAt) : tr("Ongoing")}</span></div></article>`).join("");
    const hasMatchingProject = state.brief && allProjects().some(project => project.name === state.brief.title);
    const draft = state.role === "client" && !hasMatchingProject ? `<article tabindex="0" role="button" class="project-card" data-route="${state.brief ? "brief" : "home"}"><span class="status pending">${state.brief ? tr("Draft brief") : tr("Start here")}</span><h3>${esc(state.brief?.title || tr("Your next good idea"))}</h3><p>${esc(state.brief?.summary || tr("Turn a rough thought into a structured, editable brief."))}</p><div class="project-meta"><span>${state.brief ? `${completeness(state.brief)}% ${tr("complete")}` : tr("No brief yet")}</span><span>${tr("Open brief")} →</span></div></article>` : "";
    return `${pageHeader("PROJECTS", "Your projects", "Open a project to see its scope, team, payment status, and dates.", state.role === "client" ? `<button class="button small" data-route="home">＋ ${tr("New idea")}</button>` : "")}<div class="project-grid">${cards}${draft}</div>`;
  }
  function projectDetailsView() {
    const project = visibleProjects().find(item => item.id === selectedProject) || visibleProjects()[0];
    if (!project) return `${pageHeader("PROJECT DETAILS", "No project selected", "Your accepted and paid projects will appear here.")}<div class="panel empty-state">${tr("No projects match this workspace yet.")}</div>`;
    const started = project.startedAt ? fmtDate(project.startedAt) : tr("Not set");
    const ended = project.completedAt ? fmtDate(project.completedAt) : tr("Ongoing");
    const days = project.startedAt && project.completedAt ? Math.max(1, Math.round((new Date(project.completedAt) - new Date(project.startedAt)) / 86400000)) : null;
    const logged=(state.hours || []).filter(entry=>entry.projectId===project.id).reduce((sum,entry)=>sum+entry.hours,0);
    const hoursForm='<form id="hours-form" class="panel"><h3>Log project hours</h3><p>'+logged.toFixed(1)+' hours logged by you</p><input type="hidden" name="projectId" value="'+esc(project.id)+'"><div class="form-grid"><div class="field"><label for="hours-amount">Hours</label><input id="hours-amount" name="hours" type="number" min="0.01" max="24" step="0.01" required></div><div class="field"><label for="hours-date">Date</label><input id="hours-date" name="date" type="date" value="'+new Date().toISOString().slice(0,10)+'" required></div></div><div class="field-actions"><button class="button small">Log hours</button></div></form>';
    const alreadyReviewed = state.reviews.some(review => review.projectId ? review.projectId === project.id : review.project === project.name);
    return `${pageHeader("PROJECT DETAILS", project.name, project.description || tr("Project overview"))}<div class="stats-grid"><div class="stat-card"><div class="micro-label">${tr("Freelancer")}</div><div class="stat-value" style="font-size:18px">${esc(project.freelancer)}</div></div><div class="stat-card"><div class="micro-label">${tr("Project amount")}</div><div class="stat-value" style="font-size:18px">${esc(project.currency)} ${esc(project.budget)}</div><div class="stat-label">${tr("Payment")} · ${project.paid ? tr("Paid") : tr("Pending")}</div></div><div class="stat-card"><div class="micro-label">${tr("Start date")}</div><div class="stat-value" style="font-size:18px">${started}</div></div><div class="stat-card"><div class="micro-label">${tr("Completion date")}</div><div class="stat-value" style="font-size:18px">${ended}</div><div class="stat-label">${days ? `${days} ${tr("days total")}` : tr("Duration in progress")}</div></div></div><div class="panel"><div class="section-heading"><div><p class="eyebrow">${tr("PROJECT IN MOTION")}</p><h3>${esc(project.name)}</h3><p>${tr("Skills:")} ${esc(project.skills || tr("To be confirmed"))}</p></div><span class="status live">${esc(tr(project.status))}</span></div>${stageRows(project)}${project.deliveryNote ? `<p>${esc(project.deliveryNote)}</p>` : ""}${/^https?:\/\//i.test(project.deliveryLink) ? `<a class="button light" href="${esc(project.deliveryLink)}" target="_blank" rel="noopener noreferrer">View delivery ↗</a>` : ""}${state.role === "client" && project.status === "Awaiting approval" ? `<div class="field-actions"><button class="button" data-action="approve-project" data-project-id="${esc(project.id)}">${tr("Approve final delivery")}</button><button class="button light" data-action="request-changes" data-project-id="${esc(project.id)}">${tr("Request changes")}</button></div>` : ""}</div>${state.role === "client" && project.status === "Completed" && !alreadyReviewed ? `<form id="review-form" class="panel"><h3>${tr("Rate this freelancer")}</h3><p>${tr("Share feedback for this project.")}</p><input type="hidden" name="projectId" value="${esc(project.id)}"><div class="form-grid"><div class="field"><label for="review-rating">${tr("Rating")}</label><select id="review-rating" name="rating"><option value="5">5 ★</option><option value="4">4 ★</option><option value="3">3 ★</option><option value="2">2 ★</option><option value="1">1 ★</option></select></div><div class="field full"><label for="review-text">${tr("Your feedback")}</label><textarea id="review-text" name="text" required></textarea></div></div><div class="field-actions"><button class="button small">${tr("Save review")}</button></div></form>` : alreadyReviewed ? `<div class="notice">${tr("You’ve already rated this freelancer for the project.")}</div>` : ""}${hoursForm}`;
  }
  function requestsView() {
    const incoming = state.requests.filter(request => state.role === "freelancer" ? request.freelancer === person().name : request.client === person().name);
    const projects = incoming.map(request => `<div class="admin-request"><div><span class="status ${request.status.toLowerCase().replace(/\s/g,"-")}">${esc(tr(request.status))}</span><h3 style="margin:11px 0 5px">${esc(request.title)}</h3><p>${esc(request.description || request.title)}</p><p>${state.role === "freelancer" ? tr("Client") : tr("Freelancer")} · ${esc(state.role === "freelancer" ? request.client : request.freelancer)} · ${tr("Budget")} ${esc(request.currency)} ${esc(request.budget)} · ${tr("Target")} ${fmtDate(request.deadline)}</p><p><strong>${tr("Skills:")}</strong> ${esc(request.skills)}</p></div><div class="inline-actions">${state.role === "freelancer" && request.status === "Pending" ? `<button class="button small" data-request="${esc(request.id)}" data-choice="accepted">${tr("Accept request")}</button><button class="button light small" data-request="${esc(request.id)}" data-choice="declined">${tr("Decline")}</button>` : state.role === "client" && request.status === "Accepted" && request.paymentStatus !== "Paid" ? `<label class="field payment-field">${tr("Payment method")}<select id="payment-method-${esc(request.id)}"><option value="UPI">UPI</option><option value="Razorpay">Razorpay</option><option value="NEFT">NEFT</option></select></label><button class="button small" data-action="pay-project" data-request-id="${esc(request.id)}">${tr("Confirm demo payment")}</button>` : `<span class="row-meta">${request.paymentStatus === "Paid" ? tr("Payment demo completed") : request.status === "Accepted" ? tr("Waiting for client payment") : ""}</span>`}</div></div>`).join("");
    const chats = (state.chatRequests || []).filter(request => state.role === "freelancer" ? request.freelancer === person().name : request.client === person().name).map(request => `<div class="admin-request"><div><span class="status ${request.status.toLowerCase()}">${esc(tr(request.status))}</span><h3>${tr("Message request")} · ${esc(request.project)}</h3><p>${state.role === "freelancer" ? tr("From client") : tr("To freelancer")} · ${esc(state.role === "freelancer" ? request.client : request.freelancer)}</p></div><div class="inline-actions">${state.role === "freelancer" && request.status === "Pending" ? `<button class="button small" data-action="chat-decision" data-chat-id="${esc(request.id)}" data-choice="accepted">${tr("Accept chat")}</button><button class="button light small" data-action="chat-decision" data-chat-id="${esc(request.id)}" data-choice="declined">${tr("Decline")}</button>` : request.status === "Accepted" ? `<button class="button small" data-route="messages" data-chat-id="${esc(request.id)}">${tr("Open messages")}</button>` : ""}</div></div>`).join("");
    return `${pageHeader("INCOMING WORK", "Client requests", "Review project requests and message requests here.")}<div class="panel"><h3>${tr("Project requests")}</h3>${projects || `<div class="empty-state">${tr("No client requests at the moment.")}</div>`}</div><div class="panel"><h3>${tr("Chat requests")}</h3>${chats || `<div class="empty-state">${tr("No message requests yet.")}</div>`}</div>`;
  }
  function messagesView() {
    const myName = person().name;
    const chats = (state.chatRequests || []).filter(request => request.status === "Accepted" && (request.client === myName || request.freelancer === myName));
    const activeChat = chats.find(request => request.id === selectedConversation) || chats[0];
    const otherName = activeChat ? (activeChat.client === myName ? activeChat.freelancer : activeChat.client) : "";
    const active = activeChat ? state.messages.filter(message => message.chatId ? message.chatId === activeChat.id : (activeChat.id === "chat-sample" && !message.conversation) || (message.from === myName && message.conversation === otherName || message.from === otherName && message.conversation === myName) && activeChat === chats.find(chat => chat.client === otherName || chat.freelancer === otherName)) : [];
    return `${pageHeader("MESSAGES", "A good handoff starts with a conversation", "Messages unlock only after both sides accept the chat request.")}<div class="message-layout"><div class="conversation-list"><p class="eyebrow">${tr("CONVERSATIONS")}</p>${chats.map(chat => { const name = chat.client === myName ? chat.freelancer : chat.client; return `<button class="conversation ${chat.id === activeChat.id ? "active" : ""}" data-conversation="${esc(chat.id)}"><strong>${esc(name)}</strong><br><small>${esc(chat.project)}</small></button>`; }).join("") || `<div class="empty-state">${tr("No accepted chat requests yet.")}</div>`}</div><section class="chat-panel">${activeChat ? `<div class="chat-messages">${active.map(message => `<div class="bubble ${message.from === myName ? "mine" : ""}">${esc(message.text)}<time>${esc(message.time || "Just now")}</time></div>`).join("")}${active.length ? "" : `<div class="empty-state">${tr("No messages in this thread yet.")}</div>`}</div><form id="message-form" data-chat-id="${esc(activeChat.id)}" class="message-entry"><input name="message" placeholder="${tr("Write a message...")}" aria-label="${tr("Write a message")}" required><button class="button small">${tr("Send")}</button></form>` : `<div class="empty-state">${tr("Once both people accept the request, the conversation will appear here.")}</div>`}</section></div>`;
  }
  function matchesView() {
    if (!state.brief) return `${pageHeader("FREELANCER MATCHES", "Build your brief first", "A clearer scope helps us suggest the right people.")}<div class="panel empty-state"><button class="button" data-route="home">${tr("Start with an idea")}</button></div>`;
    const sort=state.matchSort || "match";
    const candidates=freelancerCatalog;
    const selected = candidates.some(p=>p.id===state.selectedFreelancerId)?state.selectedFreelancerId:candidates[0]?.id;
    const cards = candidates.map(freelancer => `<article class="freelancer-card ${selected === freelancer.id ? "selected" : ""}"><div class="freelancer-card-head"><span class="avatar">${esc(initials(freelancer.name))}</span><div><h3>${esc(freelancer.name)}</h3><p>${esc(freelancer.title)}</p></div><span class="rating-badge">★ ${freelancer.rating.toFixed(1)}</span></div><p class="freelancer-location">⌖ ${esc(freelancer.location)} · ${esc(freelancer.currency)} ${esc(freelancer.rate)}${tr("/hour")}</p><div class="skill-chips">${freelancer.skills.map(skill => `<span class="skill-chip ${freelancer.matched.includes(skill) ? "matched" : ""}">${freelancer.matched.includes(skill) ? "✓ " : ""}${esc(tr(skill))}</span>`).join("")}</div><div class="freelancer-actions"><button class="button light small" data-action="select-freelancer" data-freelancer-id="${esc(freelancer.id)}">${selected === freelancer.id ? tr("Selected") : tr("Select freelancer")}</button><button class="quiet-button" data-action="request-chat" data-freelancer-id="${esc(freelancer.id)}">${tr("Request chat")}</button><button class="button small" data-action="create-project-request" data-freelancer-id="${esc(freelancer.id)}">${tr("Send project request")}</button></div></article>`).join("");
    return `${pageHeader("SUGGESTED FREELANCERS", "Find the right maker", "Matches are based on the skills and needs in your submitted brief.", `<label class="sort-control">${tr("Sort by")}<select id="match-sort"><option value="match" ${sort === "match" ? "selected" : ""}>${tr("Best match")}</option><option value="price" ${sort === "price" ? "selected" : ""}>${tr("Price: low to high")}</option><option value="location" ${sort === "location" ? "selected" : ""}>${tr("Location")}</option><option value="rating" ${sort === "rating" ? "selected" : ""}>${tr("Rating")}</option></select></label>`)}<div class="match-brief-summary"><strong>${esc(state.brief.title)}</strong><span>${tr("Brief completeness")} · ${completeness(state.brief)}%</span><button class="quiet-button" data-route="brief">${tr("Edit brief")}</button></div><div class="freelancer-grid">${cards || "<p>No matching profiles yet.</p>"}</div><div class="notice">${tr("Matches are calculated using backend freelancer profiles.")}</div>`;
  }
  function profileView() {
    const profile = person();
    const freelancer = state.role === "freelancer";
    const own = freelancerCatalog.find(item => item.id === actor.id)?.raw;
    const suggestedSkills = state.portfolioEdited ? state.portfolio.skills : freelancerCatalog.find(item => item.name === profile.name)?.skills.join(", ") || state.portfolio.skills;
    const currencyField = `<div class="field"><label for="profile-currency">Preferred currency</label><select id="profile-currency" name="currency">${["USD","EUR","GBP","INR"].map(option => `<option ${(own?.currency || state.currency || "INR") === option ? "selected" : ""}>${option}</option>`).join("")}</select></div>`;
    const pricingFields = `<div class="field full"><p class="notice">Set your project budget range so clients with matching budgets can find you.</p></div>${currencyField}<div class="field"><label for="profile-location">Location</label><input id="profile-location" name="location" maxlength="100" value="${esc(own?.location === "Unspecified" ? "" : own?.location || "")}"></div><div class="field"><label for="profile-min">Minimum project budget</label><input id="profile-min" name="min" type="number" min="0" max="1000000000" step="0.01" required value="${esc(own?.min ?? "")}"></div><div class="field"><label for="profile-max">Maximum project budget</label><input id="profile-max" name="max" type="number" min="0" max="1000000000" step="0.01" required value="${esc(own?.max ?? "")}"></div><div class="field"><label for="profile-rate">Hourly rate</label><input id="profile-rate" name="hourlyRate" type="number" min="0" max="1000000000" step="0.01" required value="${esc(own?.hourlyRate ?? "")}"></div><div class="field"><label for="profile-available">Availability</label><select id="profile-available" name="available"><option value="true" ${own?.available !== false ? "selected" : ""}>Available for projects</option><option value="false" ${own?.available === false ? "selected" : ""}>Unavailable</option></select></div>`;
    return `${pageHeader("PROFILE SETTINGS", "A little context goes a long way", "Freelancer profile changes are saved by the backend. Other account details are managed by your sign-in provider.")}<form id="profile-form" class="panel"><div class="form-grid"><div class="field"><label for="profile-name">Full name</label><input id="profile-name" name="name" value="${esc(own?.fullName || profile.name)}" ${freelancer?"required":"readonly"}></div><div class="field"><label for="profile-email">Email</label><input id="profile-email" type="email" name="email" value="" readonly placeholder="Managed by account provider"></div><div class="field"><label for="profile-title">Professional role</label><input id="profile-title" name="title" value="${esc(own?.professionalRole || profile.title)}" ${freelancer?"":"readonly"}></div>${freelancer ? `<div class="field"><label for="profile-skills">Skills</label><input id="profile-skills" name="skills" value="${esc(suggestedSkills)}"></div><div class="field full"><label for="profile-bio">Short introduction</label><textarea id="profile-bio" name="bio">${esc(state.portfolio.bio)}</textarea></div>${pricingFields}` : `<div class="field"><label for="profile-company">Company / studio</label><input id="profile-company" name="company" value="" readonly></div>${currencyField}`}</div><div class="field-actions"><button class="button">Save changes</button><button class="button light" type="button" data-action="reset-profile">Reset form</button></div></form><div class="notice">Account settings are managed separately from the workspace profile.</div>`;
  }
  function portfolioView() {
    const currentProfile = person();
    const candidate = freelancerCatalog.find(item => item.name === currentProfile.name);
    const p = candidate && !state.portfolioEdited ? { ...state.portfolio, role:candidate.title, skills:candidate.skills.join(", ") } : state.portfolio;
    return `${pageHeader("PORTFOLIO BUILDER", "Show the work behind the work", "Edit your introduction and featured project. This preview is not published to a public URL.")}<form id="portfolio-form"><div class="panel"><p class="eyebrow">PROFILE INTRODUCTION</p><div class="form-grid"><div class="field"><label for="portfolio-role">Professional role</label><input id="portfolio-role" name="role" value="${esc(p.role)}"></div><div class="field"><label for="portfolio-skills">Skills</label><input id="portfolio-skills" name="skills" value="${esc(p.skills)}"></div><div class="field full"><label for="portfolio-bio">Professional summary</label><textarea id="portfolio-bio" name="bio">${esc(p.bio)}</textarea></div><div class="field full"><label for="portfolio-project">Featured project</label><input id="portfolio-project" name="project" value="${esc(p.project)}"></div></div><div class="field-actions"><button class="button">Save portfolio</button><button class="button light" type="button" data-action="preview-portfolio">Preview card</button></div></div><div id="portfolio-preview"></div></form>`;
  }
  function submitView() {
    const active = visibleProjects().filter(project => project.paid && project.status === "In progress");
    const project = active.find(item => item.id === selectedProject) || active[0];
    if (!project) return pageHeader("FINAL DELIVERY", "No active projects", "Accepted projects appear here after the client confirms payment.", '<button class="button" data-route="requests">View requests</button>');
    return `${pageHeader("FINAL DELIVERY", "Ready to hand over?", "Choose the project and describe the completed work before submitting it.")}<div class="panel"><form id="submit-form"><div class="form-grid"><div class="field"><label for="submit-project">${tr("Project name")}</label><select id="submit-project" name="projectId">${active.map(item => `<option value="${esc(item.id)}" ${item.id === project.id ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select></div><div class="field"><label for="submit-client">${tr("Client name")}</label><input id="submit-client" readonly value="${esc(project.client)}"></div><div class="field full"><label for="completion-note">${tr("Completion note")}</label><textarea id="completion-note" name="note" placeholder="${tr("Summarize what is included in the handoff...")}" required>${esc(project.deliveryNote || "")}</textarea></div><div class="field full"><label for="completion-link">${tr("Completed project link")}</label><input id="completion-link" name="link" type="url" pattern="https?://.+" placeholder="https://…" value="${esc(project.deliveryLink || "")}" required></div></div><div class="field-actions"><button class="button">${tr("Submit project for approval")}</button></div></form><div class="notice">${tr("The delivery link and note are saved for the client to review.")}</div></div>`;
  }
  function adminView() {
    const a=state.admin;
    if(!a) return pageHeader("ADMINISTRATION","Workspace overview","Loading workspace figures.");
    const filter=state.adminRoleFilter || "All";
    const max=Math.max(1,...a.chart.map(day=>day.completed));
    return pageHeader("ADMINISTRATION","Workspace overview","Current backend records.")+
      '<div class="stats-grid">'+[["Clients",a.clients],["Freelancers",a.freelancers],["Active projects",a.activeProjects],["Completed projects",a.completedProjects]].map(([title,n])=>'<div class="stat-card"><div class="micro-label">'+title+'</div><div class="stat-value">'+n+'</div></div>').join("")+'</div>'+
      '<div class="content-grid"><section class="panel"><h3>Completed projects</h3><label class="sort-control">Month<input type="month" id="admin-month" value="'+esc(a.month)+'"></label><div class="admin-chart" aria-label="Completed projects by day">'+a.chart.map(day=>'<div class="bar-column" aria-label="Day '+esc(day.date.slice(-2))+': '+day.completed+' completed"><span class="bar-count">'+day.completed+'</span><div class="bar-track"><div class="bar" style="height:'+Math.max(0,day.completed/max*100)+'%"></div></div><small>'+day.date.slice(-2)+'</small></div>').join("")+'</div></section>'+
      '<section class="panel"><h3>Logged hours: '+a.loggedHours.toFixed(1)+'</h3><label class="field">Show hours for<select id="admin-role-filter">'+["All","Client","Freelancer"].map(x=>'<option '+(filter===x?'selected':'')+'>'+x+'</option>').join("")+'</select></label><div class="list-row">Projects awaiting response <strong>'+a.pendingProjectRequests+'</strong></div><div class="list-row">Verification requests <strong>'+a.pendingVerificationRequests+'</strong></div></section></div>';
  }
  function verificationView() {
    const applications = state.verifications;
    return `${pageHeader("VERIFICATION", "Freelancer verification", "Review demo applications. No document images or identity numbers are stored.")}<div class="panel">${applications.map((application,index) => `<div class="admin-request"><div><span class="status ${application.status === "Verified" ? "approved" : application.status === "Rejected" ? "declined" : "pending"}">${esc(tr(application.status))}</span><h3>${esc(application.name)}</h3><p>${tr("Profile")} · ${esc(application.role)} · ${tr("Submitted")} ${esc(fmtDate(application.submittedAt?.slice(0,10)))}</p><p>${tr("Documents selected in local demo")}: ${application.resumeSelected ? tr("Resume") : ""}${application.resumeSelected && application.identitySelected ? " · " : ""}${application.identitySelected ? tr("Identity document") : ""}</p></div><div class="inline-actions">${application.status === "Pending review" ? `<button class="button small" data-action="verify-decision" data-index="${index}" data-choice="approved">${tr("Approve demo")}</button><button class="button light small" data-action="verify-decision" data-index="${index}" data-choice="rejected">${tr("Reject")}</button>` : ""}</div></div>`).join("") || `<div class="empty-state">${tr("No verification applications yet.")}</div>`}<div class="notice">${tr("This demo cannot inspect uploaded files. Real verification requires private, access-controlled storage and a secure review service.")}</div></div>`;
  }
  function descriptionView() {
    const who = person();
    const suggestedSkills = state.portfolioEdited ? state.portfolio.skills : freelancerCatalog.find(item => item.name === who.name)?.skills.join(", ") || state.portfolio.skills;
    const freelancerReviews = state.reviews.filter(review => review.freelancer === who.name || allProjects().some(project => project.name === review.project && project.freelancer === who.name));
    const verification = state.verifications.find(application => application.freelancerId === actor.id);
    const average = freelancerReviews.length ? (freelancerReviews.reduce((sum,review) => sum + Number(review.rating),0)/freelancerReviews.length).toFixed(1) : tr("No ratings yet");
    return `${pageHeader("FREELANCER PROFILE", "Your professional description", "Your profile is the first thing clients see in a match.")}<div class="panel"><div class="right-profile"><span class="avatar" style="width:58px;height:58px;flex:0 0 58px;font-size:16px">${esc(initials(who.name))}</span><div><h3 style="margin:0">${esc(who.name)}</h3><div class="profile-role">${esc(who.title)}</div></div><span class="status ${verification?.status === "Verified" ? "approved" : "pending"}">${esc(tr(verification?.status || "Not verified"))}</span></div><div class="rail-divider"></div><div class="content-grid"><div><p class="eyebrow">${tr("ABOUT")}</p><p>${esc(state.portfolio.bio)}</p><p><strong>${tr("Skills")}</strong><br>${esc(suggestedSkills)}</p><button class="button light small" data-route="settings">${tr("Edit profile")}</button></div><div><p class="eyebrow">${tr("WORKSPACE SNAPSHOT")}</p><p>${tr("Active projects")} · ${allProjects().filter(project => project.freelancer === who.name && project.status !== "Completed").length}<br>${tr("Completed in demo")} · ${allProjects().filter(project => project.freelancer === who.name && project.status === "Completed").length}<br>${tr("Client rating")} · ${average}</p></div></div></div>`;
  }
  function verificationBlock() {
    const who = person();
    const verification = state.verifications.find(application => application.freelancerId === actor.id);
    return `<div class="rail-verification"><span class="status ${verification?.status === "Verified" ? "approved" : verification?.status === "Rejected" ? "declined" : verification ? "pending" : ""}">${esc(tr(verification?.status || "Not verified"))}</span><form id="verification-form" class="panel"><h3>${tr("Request a verified profile")}</h3><p>${tr("Select a resume and an identity-document sample for this demo. Only document types are recorded; file contents are never uploaded or stored.")}</p><div class="form-grid"><div class="field"><label for="resume-file">${tr("Resume (demo only)")}</label><input id="resume-file" type="file" accept=".pdf,.doc,.docx"></div><div class="field"><label for="identity-file">${tr("Identity document (demo only)")}</label><input id="identity-file" type="file" accept=".pdf,.jpg,.jpeg,.png"></div></div><button class="button small" ${["Pending review","Verified"].includes(verification?.status) ? "disabled" : ""}>${tr("Submit demo verification request")}</button></form></div>`;
  }
  function view() {
    const route = state.route;
    if (route === "home") return state.role === "freelancer" ? descriptionView() : homeView();
    if (route === "brief") return briefView();
    if (route === "timeline" || route === "roadmap") return roadmapView();
    if (route === "projects") return projectsView();
    if (route === "project-details") return projectDetailsView();
    if (route === "matches") return matchesView();
    if (route === "requests") return requestsView();
    if (route === "messages") return messagesView();
    if (route === "settings") return profileView();
    if (route === "portfolio") return portfolioView();
    if (route === "submit") return submitView();
    if (route === "description") return descriptionView();
    if (route === "verification") return verificationView();
    if (route === "admin") return adminView();
    return homeView();
  }
  function render() {
    if (!state.role) {
      window.location.replace('index.html');
      return;
    }
    document.body.classList.toggle("dark-mode", state.theme === "dark");
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) themeMeta.content = state.theme === "dark" ? "#474C80" : "#F9D877";
    const app = document.getElementById("app");
    document.documentElement.lang = state.language || "en";
    app.innerHTML = state.role
      ? `<div class="app-shell">${header()}<div class="workspace">${rails()}</div></div>`
      : "";
    window.BriefReadyI18n.apply(app, state.language);
    const projectPicker = app.querySelector(".project-picker");
    if (projectPicker) projectPicker.addEventListener("toggle", () => { state.timelinePickerOpen = projectPicker.open; });
    if (!state.role) animateBrand();
    const thread = app.querySelector(".chat-messages");
    if (thread) thread.scrollTop = thread.scrollHeight;
    revealOnScroll(app);
  }
  function revealOnScroll(root) {
    const items = root.querySelectorAll("[data-reveal]");
    if (!items.length) return;
    if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      items.forEach(item => item.classList.add("revealed"));
      return;
    }
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add("revealed");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: .12 });
    items.forEach(item => observer.observe(item));
  }
  function animateBrand() {
    const target = document.getElementById("typed-brand");
    if (!target) return;
    const word = "Unvague";
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      target.textContent = word;
      return;
    }
    let position = 0;
    target.textContent = "";
    const typeNext = () => {
      if (!target.isConnected) return;
      target.textContent = word.slice(0, ++position);
      if (position < word.length) window.setTimeout(typeNext, 58);
    };
    window.setTimeout(typeNext, 180);
  }
  function analyze() {
    const idea=document.getElementById("idea-input")?.value.trim();
    if(!idea) return toast("Add a few words about the project before analyzing.");
    if(busy) return;
    const button=document.querySelector('[data-action="analyze"]');
    button.disabled=true; button.textContent="Analyzing...";
    run(async()=>{
      state.brief=briefModel(await api("/briefs","POST",{request:idea,language:state.language}));
      state.route="brief";
    },"Brief created. Review the details.").finally(()=>{if(button.isConnected){button.disabled=false;button.textContent="Analyze & Send";}});
  }
  function createProjectRequest(freelancerId) {
    if(!state.brief) return toast("Create a brief first.");
    const {budget,deadline,id,currency}=state.brief;
    const startDate=new Date().toISOString().slice(0,10);
    if(!Number(budget)||!deadline || deadline<startDate) return toast("Add a budget and a target date on or after today.");
    run(async()=>{
      await api("/requests","POST",{type:"project",briefId:id,freelancerId,amount:Number(budget),currency,startDate,endDate:deadline});
      state.route="requests";
    },"Project request sent.");
  }
  function requestChat(freelancerId) {
    if(!state.brief) return toast("Create a brief first.");
    run(()=>api("/requests","POST",{type:"chat",briefId:state.brief.id,freelancerId}),"Chat request sent.");
  }
  function completeDemoPayment(request) {
    const method=document.getElementById("payment-method-"+request.id)?.value;
    if(method) run(()=>api("/projects/"+request.projectId+"/payment","POST",{method,confirmed:true}),"Simulated payment confirmed.");
  }
  function setProjectStatus(projectId, status) {
    run(()=>api("/projects/"+projectId+"/review","POST",{decision:status==="Completed"?"accept":"request_changes"}),"Review saved.");
  }
  function updateStage(form) {
    const project=projectById(document.getElementById("stage-project").value);
    const stage=project?.stages[Number(document.getElementById("stage-select").value)];
    if(!stage) return toast("Add a stage first.");
    const completion=Number(document.getElementById("stage-progress").value);
    if(![0,100].includes(completion)) return toast("Choose 0% or 100% for this milestone.");
    const title=document.getElementById("stage-name").value.trim();
    const targetDate=document.getElementById("stage-deadline").value;
    run(()=>api("/projects/"+project.id+"/milestones/"+stage.id,"PATCH",{title,completed:completion===100,...(targetDate?{targetDate}:{})}),"Milestone saved.");
  }
  function closeMenus(except) {
    document.querySelectorAll(".control-wrap.open").forEach(menu => {
      if (menu === except) return;
      menu.classList.remove("open");
      menu.querySelector("[aria-expanded]").setAttribute("aria-expanded", "false");
      menu.querySelector(".control-popover, .notification-popover").hidden = true;
    });
  }
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeMenus();
    if (event.target.matches(".project-card") && ["Enter"," "].includes(event.key)) {
      event.preventDefault();
      event.target.click();
    }
  });
  document.addEventListener("click", event => {
    const target = event.target.closest("button, [data-route], .project-card");
    closeMenus(event.target.closest(".control-wrap"));
    if (!target) return;
    if (target.dataset.enterRole) { setRole(target.dataset.enterRole); return; }
    if (target.dataset.pickRole) { selectedRole = target.dataset.pickRole; render(); return; }
    if (target.dataset.projectId) {
      const selected = projectById(target.dataset.projectId);
      if (selected) {
        selectedProject = selected.id;
        state.selectedProject = selected.id;
        state.project = selected;
        persist();
      }
    }
    if (target.dataset.route === "messages" && target.dataset.chatId) selectedConversation = target.dataset.chatId;
    if (target.dataset.route) { setRoute(target.dataset.route); return; }
    if (target.dataset.theme) { state.theme = target.dataset.theme; persist(); renderPreservingEdits(); return; }
    if (target.dataset.request) {
      run(()=>api("/requests/"+target.dataset.request,"PATCH",{status:target.dataset.choice}),"Request updated.");
      return;
    }
    if (target.dataset.action === "pay-project") {
      const request=state.requests.find(item=>item.id===target.dataset.requestId);
      if(request?.status==="Accepted") completeDemoPayment(request);
      return;
    }
    if (target.dataset.action === "chat-decision") {
      run(()=>api("/requests/"+target.dataset.chatId,"PATCH",{status:target.dataset.choice}),"Chat request updated.");
      return;
    }
    if (target.dataset.conversation) {
      selectedConversation=target.dataset.conversation; setRoute("messages"); return;
    }
    if (target.dataset.sampleIdea) {
      const ideas = {
        "online-store":"I want to launch an online shop for handmade home goods, with product pages, secure checkout, and a simple way to manage orders.",
        "mobile-app":"I need a mobile app for local fitness classes with schedules, booking, payments, and clear accessibility support.",
        "brand-website":"I’m starting a small coffee brand and need a visual identity and a responsive website to tell our story."
      };
      const input = document.getElementById("idea-input");
      if (input) { input.value = ideas[target.dataset.sampleIdea] || ""; input.focus(); }
      return;
    }
    const action = target.dataset.action;
    if (action === "enter") { setRole(selectedRole); return; }
    if (action === "theme-menu") {
      const wrapper = target.closest(".control-wrap");
      const open = wrapper.classList.toggle("open");
      target.setAttribute("aria-expanded", String(open));
      wrapper.querySelector(".control-popover").hidden = !open;
      return;
    }
    if (action === "landing-home") { event.preventDefault(); window.scrollTo({ top:0, behavior:"smooth" }); return; }
    if (action === "logout") {
      UnvagueAPI.signOut();
      window.location.href="login.html"; return;
    }
    if (action === "mobile-menu") { target.setAttribute("aria-expanded", document.getElementById("left-rail").classList.toggle("open")); return; }
    if (action === "analyze") { analyze(); return; }
    if (action === "voice") { toggleVoice(); return; }
    if (action === "notifications") {
      const wrapper = target.closest(".notification-wrap");
      const open = wrapper.classList.toggle("open");
      target.setAttribute("aria-expanded", String(open));
      wrapper.querySelector(".notification-popover").hidden = !open;
      return;
    }
    if (action === "select-freelancer") { state.selectedFreelancerId = target.dataset.freelancerId; persist(); render(); return; }
    if (action === "request-chat") { requestChat(target.dataset.freelancerId); return; }
    if (action === "create-project-request") { createProjectRequest(target.dataset.freelancerId); return; }
    if (action === "currency") { toast("Demo currency: USD. Change it in profile settings."); return; }
    if (action === "add-stage") {
      const project=projectById(document.getElementById("stage-project").value);
      if(project) run(()=>api("/projects/"+project.id+"/milestones","POST",{title:"New project stage",targetDate:project.deadline}),"Stage added.");
      return;
    }
    if (action === "approve-project") { setProjectStatus(target.dataset.projectId,"Completed"); return; }
    if (action === "request-changes") { setProjectStatus(target.dataset.projectId,"In progress"); return; }
    if (action === "verify-decision") {
      const v=state.verifications[Number(target.dataset.index)];
      if(v) run(()=>api("/admin/verifications/"+v.id+"/"+(target.dataset.choice==="approved"?"approve":"reject"),"POST",{}),"Verification decision saved.");
      return;
    }
    if (action === "preview-portfolio") { document.getElementById("portfolio-preview").innerHTML = portfolioCard(); return; }
    if (action === "reset-profile") { target.form.reset(); toast("Unsaved changes cleared."); return; }
  });
  function portfolioCard() {
    const p = Object.fromEntries(new FormData(document.getElementById("portfolio-form")));
    return `<div class="panel" style="margin-top:14px;border:1.5px solid var(--ink)"><p class="eyebrow">PREVIEW · NOT PUBLISHED</p><h2>${esc(p.role)}</h2><p>${esc(p.bio)}</p><p><strong>Selected skills</strong><br>${esc(p.skills)}</p><div class="notice">${esc(p.project)}</div></div>`;
  }
  function toggleVoice() {
    const note = document.getElementById("voice-note");
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) { toast("Voice input is not supported in this browser."); return; }
    if (recording) { recognition?.stop(); recording = false; if (note) note.textContent = "Voice input stopped."; renderPreservingEdits(); return; }
    recognition = new Speech();
    recognition.lang = ({ en:"en-US", hi:"hi-IN", gu:"gu-IN", mr:"mr-IN" })[state.language] || "en-US";
    recognition.interimResults = true;
    recording = true;
    renderPreservingEdits();
    const original = document.getElementById("idea-input").value;
    const noteNow = document.getElementById("voice-note");
    if (noteNow) noteNow.textContent = "Listening… speak clearly, then select the square button to stop.";
    recognition.onresult = event => {
      const transcript = Array.from(event.results).map(result => result[0].transcript).join("");
      const current = document.getElementById("idea-input");
      if (current) current.value = `${original} ${transcript}`.trim();
    };
    recognition.onerror = event => { recording = false; toast(`Voice input stopped: ${event.error}.`); renderPreservingEdits(); };
    recognition.onend = () => { recording = false; renderPreservingEdits(); };
    try { recognition.start(); }
    catch (error) { recording = false; console.error(error); toast("Could not start voice input. Please try again."); renderPreservingEdits(); }
  }
  document.addEventListener("change", event => {
    const briefForm = event.target.closest("#brief-form");
    if (briefForm) updateBriefScore(briefForm);
    if (event.target.matches("[data-language]")) {
      state.language = event.target.value;
      localStorage.setItem('workspaceLanguage', state.language);
      persist(); renderPreservingEdits();
      return;
    }
    if (event.target.id === "file-picker") {
      const files = Array.from(event.target.files || []);
      attachedFiles = files.map(file => `${file.name} · ${(file.size / 1024).toFixed(0)} KB`);
      const list = document.getElementById("file-list");
      if (list) list.innerHTML = attachedFiles.map(file => `<span class="file-chip">${esc(file)}</span>`).join("");
      if (files.length) toast("File names are shown for preview only. No files are uploaded or saved.");
    }
    if (event.target.id === "match-sort") { state.matchSort = event.target.value; setRoute("matches"); }
    if (event.target.id === "admin-month") { state.adminMonth = event.target.value; setRoute("admin"); }
    if (event.target.id === "admin-role-filter") { state.adminRoleFilter = event.target.value; setRoute("admin"); }
    if (event.target.matches("[data-timeline-project]")) {
      state.timelineProjectIds = Array.from(document.querySelectorAll("[data-timeline-project]:checked")).map(input => input.value);
      persist(); render();
    }
    if (["stage-project","submit-project"].includes(event.target.id)) {
      const project = projectById(event.target.value);
      if (!project) return;
      state.project = project; state.selectedProject = project.id; selectedProject = project.id;
      persist(); render();
    }
    if (event.target.id === "stage-select") {
      const stage = projectById(document.getElementById("stage-project").value).stages[Number(event.target.value)];
      if (!stage) return;
      document.getElementById("stage-progress").value = stage.progress;
      document.getElementById("stage-deadline").value = stage.deadline || "";
      document.getElementById("stage-name").value = stage.name;
    }
  });
  document.addEventListener("input", event => {
    const form = event.target.closest("#brief-form");
    if (form) updateBriefScore(form);
  });
  document.addEventListener("submit", event => {
    event.preventDefault();
    const form=event.target, data=Object.fromEntries(new FormData(form));
    if(form.matches(".clarification-form")) {
      run(()=>api("/briefs/"+state.brief.id+"/clarify","POST",{category:form.dataset.category,answer:data.answer.trim(),version:state.brief.version}),"Clarification saved.");
    } else if(form.id==="brief-form") {
      const b=state.brief;
      const details={
        projectName:data.title,description:data.summary,category:data.category,
        skills:list(data.skills),deliverables:list(data.deliverables),
        deadline:data.deadline || b.rawDeadline || null,
        budget:data.budget ? (data.currency || b.currency)+" "+data.budget:null,
        duration:data.timelineWeeks ? data.timelineWeeks+" weeks":b.rawDuration || null,
        references:data.hasReferences==="Yes"?(b.rawReferences.filter(x=>x!=="No").length?b.rawReferences.filter(x=>x!=="No"):["Yes"]):data.hasReferences==="No"?["No"]:b.rawReferences,
        contentReadiness:data.contentReady || b.rawContent || null,scopeClarity:data.scopeLevel
      };
      run(async()=>{await api("/briefs/"+b.id+"/details","PATCH",{version:b.version,details});state.route="matches";},"Brief saved.");
    } else if(form.id==="stage-form") updateStage(form);
    else if(form.id==="message-form") {
      const chat=state.chatRequests.find(r=>r.id===form.dataset.chatId);
      if(chat && data.message.trim()) run(()=>api("/messages","POST",{briefId:chat.briefId,freelancerId:chat.freelancerId,message:data.message.trim()}),"Message sent.");
    } else if(form.id==="profile-form") {
      if(state.role==="freelancer") {
        if(Number(data.max)<Number(data.min)) {toast("Maximum project budget must be at least the minimum.");return;}
        run(()=>api("/freelancers/me","PATCH",{fullName:data.name,professionalRole:data.title||"Freelancer",bio:data.bio||"Freelancer",skills:list(data.skills),currency:data.currency,location:data.location.trim()||"Unspecified",min:Number(data.min),max:Number(data.max),hourlyRate:Number(data.hourlyRate),available:data.available==="true"}),"Profile saved.");
      }
      else {state.currency=data.currency;persist();toast("Currency preference saved.");}
    } else if(form.id==="portfolio-form") {
      run(()=>api("/freelancers/me","PATCH",{professionalRole:data.role||"Freelancer",bio:data.bio||"Freelancer",skills:list(data.skills),portfolio:data.project.trim()?[data.project.trim()]:[]}),"Portfolio saved.");
    } else if(form.id==="submit-form") {
      run(()=>api("/projects/"+data.projectId+"/delivery","POST",{link:data.link,note:data.note}),"Delivery submitted for review.");
    } else if(form.id==="hours-form") {
      run(()=>api("/hours","POST",{projectId:data.projectId,hours:Number(data.hours),date:data.date}),"Hours logged.");
    } else if(form.id==="review-form") {
      run(()=>api("/projects/"+data.projectId+"/rating","POST",{score:Number(data.rating),comment:data.text}),"Rating saved.");
    } else if(form.id==="verification-form") {
      const documents=[];
      if(document.getElementById("resume-file")?.files.length) documents.push("resume");
      if(document.getElementById("identity-file")?.files.length) documents.push("identity_document");
      if(!documents.length) return toast("Select a demo document.");
      run(()=>api("/verifications","POST",{documents}),"Verification request submitted.");
    }
  });
  (async()=>{
    try {
      const settings=await UnvagueAPI.settings();
      if(!UnvagueAPI.hasSession() && !(settings.storage==="local"&&entryRole)) {location.replace("login.html");return;}
      await setRole(entryRole || undefined);
      history.replaceState(null,"",location.pathname+location.hash);
    } catch(error) {document.getElementById("app").textContent=error.message;}
  })();
})();
