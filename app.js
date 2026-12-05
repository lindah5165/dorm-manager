/* Dorm Manager - shared household application.
   Requires config.js with Supabase URL and anon key. */
(() => {
  const $ = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => [...root.querySelectorAll(s)];
  const config = window.DORM_CONFIG || {};
  /* ==========================================
     DARK MODE / THEME MANAGEMENT
     ========================================== */
  const themeKey = "dorm-manager-theme";
  let darkMode = false;
  try {
    darkMode = localStorage.getItem(themeKey) === "dark";
  } catch (error) {
    console.warn("Could not load theme preference.", error);
  }
  function applyTheme() {
    document.documentElement.setAttribute(
      "data-theme",
      darkMode ? "dark" : "light"
    );
    const button = $("#themeToggle");
    if (button) {
      button.textContent = darkMode
        ? "☀ Light Mode"
        : "☾ Dark Mode";
      button.setAttribute(
        "aria-pressed",
        String(darkMode)
      );
    }
  }
  function toggleTheme() {
    darkMode = !darkMode;
    try {
      localStorage.setItem(
        themeKey,
        darkMode ? "dark" : "light"
      );
    } catch (error) {
      console.warn("Could not save theme preference.", error);
    }
    applyTheme();
  }
  applyTheme();
  /* ==========================================
     END THEME MANAGEMENT
     ========================================== */
  let supabase = null, user = null, profile = null, household = null, members = [];
  let authMode = "login", currentPage = "dashboard", currentTab = "shopping";
  let dialogTable = "", editingId = null, cached = {};
  const pageTitles = {dashboard:"Dashboard",calendar:"Calendar & Tasks",shopping:"Household Needs",communication:"Communication",expenses:"Expenses",household:"Profile & Household",settings:"Settings"};
  const tableLabels = {
    chores:{title:"Chores", fields:[["title","Chore name","text",true],["assigned_to","Assigned to","member"],["due_date","Due date","date"],["frequency","Repeat","select",false,["Once","Daily","Weekly","Monthly"]],["status","Status","select",false,["To do","In progress","Done"]],["notes","Notes","textarea"]]},
    events:{title:"Calendar events",fields:[["title","Event title","text",true],["event_date","Date and time","datetime-local",true],["location","Location","text"],["description","Details","textarea"]]},
    shopping_items:{title:"Shopping items",fields:[["name","Item","text",true],["quantity","Quantity / notes","text"],["added_by","Added by","member"],["next_buyer","Next planned buyer","member"],["status","Status","select",false,["Needed","Claimed","Purchased"]]]},
    moving_items:{title:"Moving-in checklist",fields:[["name","Item","text",true],["category","Room","select",true,["Bedroom","Bathroom","Kitchen","Common Area","Other"]],["assigned_to","Assigned to","member"],["status","Status","select",false,["Needed","In progress","Purchased","Packed"]],["notes","Notes","textarea"]]},
    expenses:{title:"Expenses",fields:[["description","Description","text",true],["amount","Amount ($)","number",true],["paid_by","Paid by","member"],["category","Category","select",false,["Groceries","Utilities","Supplies","Furniture","Other"]],["expense_date","Date","date",true],["notes","Notes","textarea"]]},
    announcements:{title:"Announcements",fields:[["title","Title","text",true],["body","Announcement","textarea",true]]},
    suggestions:{title:"Suggestions",fields:[["title","Suggestion","text",true],["body","Details","textarea"],["anonymous","Post anonymously","checkbox"]]},
    messages:{title:"Message",fields:[["body","Message","textarea",true]]},
    household_contacts:{title:"Household contacts",fields:[["name","Contact name","text",true],["role","Role","text"],["phone","Phone","tel"],["email","Email","email"],["notes","Notes","textarea"]]},
    wishlist_links:{title:"Wishlist links",fields:[["title","Link name","text",true],["url","URL","url",true],["notes","Notes","textarea"]]}
  };
  const memberName = id => members.find(m=>m.user_id===id)?.display_name || (id===user?.id ? profile?.full_name : "") || "Not assigned";
  const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fmtDate = v => v ? new Date(v).toLocaleString([], {dateStyle:"medium", ...(String(v).includes("T")?{timeStyle:"short"}:{})}) : "—";
  function toast(msg){const el=$("#toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600)}
  function notice(msg){const el=$("#notice");el.textContent=msg;el.classList.toggle("hidden",!msg)}
  function requireHousehold(){if(!household){notice("Create a household or join one to start using shared features.");return false}notice("");return true}
  async function db(table){if(!requireHousehold())return [];const {data,error}=await supabase.from(table).select("*").eq("household_id",household.id).order("created_at",{ascending:false});if(error){toast(error.message);return []}cached[table]=data||[];return cached[table]}
  async function save(table,payload,id){let q=supabase.from(table);const row={...payload,household_id:household.id};const result=id?await q.update(row).eq("id",id).select().single():await q.insert(row).select().single();if(result.error)throw result.error;return result.data}
  async function remove(table,id){const {error}=await supabase.from(table).delete().eq("id",id);if(error)throw error}
  function empty(msg){return `<div class="empty">${esc(msg)}</div>`}
  function pageHead(title,desc,button,label){return `<div class="page-heading"><div><h3>${title}</h3><p>${desc}</p></div>${button?`<button class="primary" data-add="${button}">+ ${label||"Add new"}</button>`:""}</div>`}
  function tableView(rows,cols,table){if(!rows.length)return empty("Nothing here yet. Add your first item to get started.");return `<div class="table-wrap"><table class="data-table"><thead><tr>${cols.map(c=>`<th>${c[1]}</th>`).join("")}<th>ACTIONS</th></tr></thead><tbody>${rows.map(r=>`<tr>${cols.map(c=>`<td>${c[2]?c[2](r):esc(r[c[0]]||"—")}</td>`).join("")}<td><div class="row-actions"><button class="small-btn" data-edit="${table}:${r.id}">Edit</button><button class="small-btn" data-delete="${table}:${r.id}">Delete</button></div></td></tr>`).join("")}</tbody></table></div>`}
  function panel(title,body,extra=""){return `<section class="panel"><div class="panel-head"><h3>${title}</h3>${extra}</div>${body}</section>`}
  function listRows(rows,render){return rows.length?`<div class="list">${rows.map(render).join("")}</div>`:empty("Nothing to show yet.")}
   function choreStatus(chore) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const due = chore.due_date
        ? new Date(chore.due_date + "T00:00:00")
        : null;
    const overdue =
        due && due < today && chore.status !== "Done";
    const status = overdue ? "Overdue" : chore.status;
    const style = chore.status === "Done"
        ? "done"
        : overdue ? "overdue" : "";
    return `<span class="pill ${style}">${esc(status)}</span>`;
}
  async function updateNotifications() {
    const wrap = $("#notificationWrap");
    const count = $("#notificationCount");
    const list = $("#notificationList");
    wrap.classList.toggle("hidden", !household);
    if (!household || !user) {
        list.innerHTML = "";
        count.classList.add("hidden");
        $("#notificationPanel").classList.add("hidden");
        $("#notificationToggle").setAttribute("aria-expanded", "false");
        return;
    }
    const householdId = household.id;
    const userId = user.id;
    const [chores, events, announcements] =
        await Promise.all([
            db("chores"),
            db("events"),
            db("announcements")
        ]);
    if (household?.id !== householdId || user?.id !== userId) {
        return;
    }
    const notifications = [];
    const now = new Date();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const nextWeek = new Date(today);
    nextWeek.setDate(nextWeek.getDate() + 7);
    const recent = new Date(now);
    recent.setDate(recent.getDate() - 7);
    // Personal chore notifications
    chores.forEach(chore => {
        if (
            chore.status === "Done" ||
            chore.assigned_to !== user.id ||
            !chore.due_date
        ) return;

        const due = new Date(
            chore.due_date + "T00:00:00"
        );

        if (due < today) {
            notifications.push({
                icon: "⚠",
                title: chore.title,
                message: "This chore is overdue.",
                type: "overdue",
                page: "calendar",
                tab: "chores"
            });
        } else if (due <= nextWeek) {
            notifications.push({
                icon: "✓",
                title: chore.title,
                message: "Upcoming chore: " +
                    due.toLocaleDateString(),
                type: "normal",
                page: "calendar",
                tab: "chores"
            });
        }
    });
    // Upcoming calendar events
    events.forEach(event => {
        const date = new Date(event.event_date);
        if (date >= now && date <= nextWeek) {
            notifications.push({
                icon: "▦",
                title: event.title,
                message: "Upcoming event: " +
                    fmtDate(event.event_date),
                type: "normal",
                page: "calendar",
                tab: "calendar"
            });
        }
    });
    // Recent household announcements
    announcements.forEach(announcement => {
        if (new Date(announcement.created_at) >= recent) {
            notifications.push({
                icon: "✉",
                title: announcement.title,
                message: "Recent household announcement.",
                type: "normal",
                page: "communication",
                tab: "announcements"
            });
        }
    });
    count.textContent = notifications.length;
    count.classList.toggle(
        "hidden",
        notifications.length === 0
    );
    list.innerHTML = notifications.length
        ? notifications.map(n => `
            <button
                type="button"
                class="notification-item ${n.type}"
                data-notification-page="${n.page}"
                data-notification-tab="${n.tab}">
                <span class="notification-icon">
                    ${n.icon}
                </span>
                <div>
                    <b>${esc(n.title)}</b>
                    <small>${esc(n.message)}</small>
                </div>
            </button>
        `).join("")
        : empty("You're all caught up!");
}
  async function render(){
         // Hide household features until the user joins or creates a household
    const householdPages = [
        "calendar",
        "shopping",
        "communication",
        "expenses"
    ];
    $$(".nav-link").forEach(button => {
        if (householdPages.includes(button.dataset.page)) {
            button.classList.toggle("hidden", !household);
        }
    });
    // Prevent access to household pages without a household
    if (!household && householdPages.includes(currentPage)) {
        currentPage = "household";
    }
    $("#pageTitle").textContent=pageTitles[currentPage];$("#pageEyebrow").textContent="YOUR HOUSEHOLD";$$(".nav-link").forEach(b=>b.classList.toggle("active",b.dataset.page===currentPage));
    $("#sideHousehold").textContent=household?.name||"No household yet";
    await updateNotifications();
    if(currentPage==="dashboard")return dashboard();
    if(currentPage==="calendar")return calendarPage();
    if(currentPage==="shopping")return shoppingPage();
    if(currentPage==="communication")return communicationPage();
    if(currentPage==="expenses")return expensesPage();
    if(currentPage==="household")return householdPage();
    if(currentPage==="settings")return settingsPage();
  }
   
   function weeklyExpenseTracker(expenses) {
    const today = new Date();
    const start = new Date(today);
    start.setHours(0, 0, 0, 0);
    start.setDate(
        start.getDate() - ((start.getDay() + 6) % 7)
    );
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const lastStart = new Date(start);
    lastStart.setDate(lastStart.getDate() - 7);
    const startKey = calendarDateKey(start);
    const endKey = calendarDateKey(end);
    const lastKey = calendarDateKey(lastStart);
    const thisWeek = expenses.filter(x =>
        x.expense_date >= startKey &&
        x.expense_date < endKey
    );
    const lastWeek = expenses.filter(x =>
        x.expense_date >= lastKey &&
        x.expense_date < startKey
    );
    const total = thisWeek.reduce(
        (sum, x) => sum + Number(x.amount || 0), 0
    );
    const lastTotal = lastWeek.reduce(
        (sum, x) => sum + Number(x.amount || 0), 0
    );
    const perMember = members.length
        ? total / members.length
        : 0;
    const change = lastTotal > 0
        ? ((total - lastTotal) / lastTotal) * 100
        : null;
    const daily = Array(7).fill(0);
    thisWeek.forEach(x => {
        const date = new Date(
            x.expense_date + "T00:00:00"
        );
        const day = (date.getDay() + 6) % 7;
        daily[day] += Number(x.amount || 0);
    });
    const max = Math.max(...daily, 1);
    const labels = [
        "Mon", "Tue", "Wed", "Thu",
        "Fri", "Sat", "Sun"
    ];
    const sunday = new Date(end);
    sunday.setDate(sunday.getDate() - 1);
    const dateOptions = {
        month: "short",
        day: "numeric"
    };
    const range =
        start.toLocaleDateString([], dateOptions) +
        " – " +
        sunday.toLocaleDateString([], dateOptions);
    return panel(
        "Weekly Expenses",
        `
        <div class="weekly-expense-range">
            ${range}
        </div>
        <div class="weekly-expense-summary">
            <div>
                <div class="weekly-expense-total">
                    $${total.toFixed(2)}
                </div>
                <small class="${
                    change === null || change === 0
                        ? "muted"
                        : change > 0
                            ? "expense-increase"
                            : "expense-decrease"
                }">
                    ${change === null
                        ? "No previous spending to compare"
                        : change === 0
                            ? "Same as last week"
                            : `${change > 0 ? "↑" : "↓"}
                               ${Math.abs(change).toFixed(1)}%
                               from last week`
                    }
                </small>
            </div>
            <div class="weekly-expense-share">
                <small class="muted">Per roommate</small>
                <strong>$${perMember.toFixed(2)}</strong>
            </div>
        </div>
        <div class="weekly-expense-chart">
            ${daily.map((amount, i) => `
                <div class="weekly-expense-day">
                    <div class="weekly-expense-track">
                        <div
                            class="weekly-expense-bar"
                            style="height:${
                                Math.max(amount / max * 100, 3)
                            }%"
                            title="${labels[i]}: $${amount.toFixed(2)}">
                        </div>
                    </div>
                    <small>${labels[i]}</small>
                </div>
            `).join("")}
        </div>
        <div class="weekly-expense-footer">
    <button type="button"
        class="weekly-expense-link"
        data-page="expenses">
        ${thisWeek.length}
        ${thisWeek.length === 1 ? "expense" : "expenses"}
        this week →
    </button>
</div>
        `,
        `<button class="text-button" data-page="expenses">
            View expenses
        </button>`
    );
}
   function weeklyChoreTracker(chores) {
    const today = new Date();
    const start = new Date(today);
    start.setHours(0, 0, 0, 0);
    start.setDate(
        start.getDate() -
        ((start.getDay() + 6) % 7)
    );
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const startKey = calendarDateKey(start);
    const endKey = calendarDateKey(end);
    const todayKey = calendarDateKey(today);
    const weekly = chores.filter(x =>
        x.due_date >= startKey &&
        x.due_date < endKey
    );
    const completed = weekly.filter(
        x => x.status === "Done"
    ).length;
    const remaining = weekly.length - completed;
    const overdue = weekly.filter(x =>
        x.status !== "Done" &&
        x.due_date < todayKey
    ).length;
    const percent = weekly.length
        ? Math.round(completed / weekly.length * 100)
        : 0;
    const sunday = new Date(end);
    sunday.setDate(sunday.getDate() - 1);
    const options = {
        month: "short",
        day: "numeric"
    };
    const range =
        start.toLocaleDateString([], options) +
        " – " +
        sunday.toLocaleDateString([], options);
    return panel(
        "Weekly Chore Completion",
        `
        <div class="weekly-expense-range">
            ${range}
        </div>
        <div class="weekly-chore-summary">
            <strong>${percent}%</strong>
            <small class="muted">
                ${completed} of ${weekly.length} completed
            </small>
        </div>
        <div class="progress"
            role="progressbar"
            aria-label="Weekly chore completion"
            aria-valuenow="${percent}"
            aria-valuemin="0"
            aria-valuemax="100">

            <span style="width:${percent}%"></span>
        </div>
        <div class="weekly-chore-stats">
            <div>
                <small>Completed</small>
                <strong class="chore-complete">
                    ${completed}
                </strong>
            </div>
            <div>
                <small>Remaining</small>
                <strong>${remaining}</strong>
            </div>
            <div>
                <small>Overdue</small>
                <strong class="chore-late">
                    ${overdue}
                </strong>
            </div>
        </div>
        `,
        `<button class="text-button"
            data-page="calendar"
            data-target-tab="chores">
            View chores
        </button>`
    );
}
   function quickActions() {
    return `
        <section class="panel quick-actions-panel">

            <div class="panel-head">
                <h3>Quick Actions</h3>
            </div>

            <div class="quick-actions-grid">

                <button class="quick-action"
                    data-add="expenses">
                    <span class="quick-action-icon">$</span>
                    Add expense
                </button>

                <button class="quick-action"
                    data-add="chores">
                    <span class="quick-action-icon">✓</span>
                    Add chore
                </button>

                <button class="quick-action"
                    data-add="events">
                    <span class="quick-action-icon">▦</span>
                    Add event
                </button>

                <button class="quick-action"
                    data-add="shopping_items">
                    <span class="quick-action-icon">🛒</span>
                    Add shopping item
                </button>

            </div>
        </section>
    `;
}
   
   async function dashboard() {
    if (!requireHousehold()) {
        $("#pageContent").innerHTML = `
            <div class="page-heading">
                <div>
                    <h3>Welcome to Dorm Manager</h3>
                    <p>Create a household or join one to begin.</p>
                </div>
                <button
                    type="button"
                    class="primary"
                    data-page="household">
                    Set up household
                </button>
            </div>
        `;
        return;
    }
    const [chores, events, shopping, ann, expenses] =
    await Promise.all([
        "chores",
        "events",
        "shopping_items",
        "announcements",
        "expenses"
    ].map(db));
    const myChores=chores.filter(x=>x.assigned_to===user.id&&x.status!=="Done");
    const upcoming=events.filter(x=>new Date(x.event_date)>=new Date()).sort((a,b)=>new Date(a.event_date)-new Date(b.event_date)).slice(0,4);
    const needed=shopping.filter(x=>x.status!=="Purchased").slice(0,4);
    $("#pageContent").innerHTML=`<section class="welcome"><span class="eyebrow">YOUR HOUSEHOLD</span><h3>Welcome back, ${esc(profile?.full_name?.split(" ")[0]||"roommate")}!</h3><p>Here's what's happening in ${esc(household.name)}.</p></section>
    <div class="grid stats"><div class="stat"><small>My open chores</small><strong>${myChores.length}</strong></div><div class="stat"><small>Items still needed</small><strong>${shopping.filter(x=>x.status!=="Purchased").length}</strong></div><div class="stat"><small>Household members</small><strong>${members.length}</strong></div></div>
    ${quickActions()}
<div class="grid two-col">${panel("My upcoming chores",listRows(myChores.slice(0,5),x=>`<div class="list-row"><div class="row-main"><b>${esc(x.title)}</b><small>Due ${fmtDate(x.due_date)}</small></div>${choreStatus(x)}</div>`),`<button class="text-button" data-page="calendar">View all</button>`)}
    ${panel("Upcoming events",listRows(upcoming,x=>`<div class="list-row"><div class="row-main"><b>${esc(x.title)}</b><small>${fmtDate(x.event_date)}</small></div></div>`),`<button class="text-button" data-page="calendar">Calendar</button>`)}
    ${panel("Household needs",listRows(needed,x=>`<div class="list-row"><div class="row-main"><b>${esc(x.name)}</b><small>Next buyer: ${esc(memberName(x.next_buyer)||"Not assigned")}</small></div><span class="pill warn">${esc(x.status)}</span></div>`),`<button class="text-button" data-page="shopping">Shopping list</button>`)}
    ${panel("Latest announcements",listRows(ann.slice(0,3),x=>`<div class="list-row"><div class="row-main"><b>${esc(x.title)}</b><small>${esc(x.body)}</small></div></div>`),`<button class="text-button" data-page="communication">View all</button>`)}
${weeklyExpenseTracker(expenses)}
${weeklyChoreTracker(chores)}
</div>`;
  } 
let calendarMonth = new Date();
calendarMonth.setDate(1);
function calendarDateKey(date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
}

function getUSHolidays(year) {
    const holidays = {};

    function add(name, date) {
        holidays[calendarDateKey(date)] = name;
    }

    function fixed(name, month, day) {
        const date = new Date(year, month, day);

        add(name, date);

        const observed = new Date(date);

        if (date.getDay() === 6) {
            observed.setDate(observed.getDate() - 1);
            add(name + " (Observed)", observed);
        }

        if (date.getDay() === 0) {
            observed.setDate(observed.getDate() + 1);
            add(name + " (Observed)", observed);
        }
    }

    function nthWeekday(month, weekday, occurrence) {
        const date = new Date(year, month, 1);

        date.setDate(
            1 + (weekday - date.getDay() + 7) % 7
            + (occurrence - 1) * 7
        );

        return date;
    }

    function lastWeekday(month, weekday) {
        const date = new Date(year, month + 1, 0);

        date.setDate(
            date.getDate() -
            (date.getDay() - weekday + 7) % 7
        );

        return date;
    }
    fixed("New Year's Day", 0, 1);
    add("Martin Luther King Jr. Day",
        nthWeekday(0, 1, 3));
    add("Presidents' Day",
        nthWeekday(1, 1, 3));
    add("Memorial Day",
        lastWeekday(4, 1));
    fixed("Juneteenth", 5, 19);
    fixed("Independence Day", 6, 4);
    add("Labor Day",
        nthWeekday(8, 1, 1));
    add("Columbus Day",
        nthWeekday(9, 1, 2));
    fixed("Veterans Day", 10, 11);
    add("Thanksgiving",
        nthWeekday(10, 4, 4));
    fixed("Christmas Day", 11, 25);
    return holidays;
}
   
function renderMonthCalendar(events, chores) {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const holidays = {
    ...getUSHolidays(year - 1),
    ...getUSHolidays(year),
    ...getUSHolidays(year + 1)
};
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(
        year, month + 1, 0
    ).getDate();
    const totalCells = Math.ceil(
        (firstDay + daysInMonth) / 7
    ) * 7;
    const today = calendarDateKey(new Date());
    const monthLabel = calendarMonth.toLocaleDateString(
        undefined,
        { month: "long", year: "numeric" }
    );
    let cells = "";
    for (let i = 0; i < totalCells; i++) {
        const date = new Date(
            year, month, i - firstDay + 1
        );
        const key = calendarDateKey(date);
        const outside = date.getMonth() !== month;
        const dayEvents = events.filter(event =>
            event.event_date &&
            calendarDateKey(new Date(event.event_date)) === key
        );
        const dayChores = chores.filter(chore =>
            chore.due_date === key
        );
        cells += `
            <div class="calendar-day
                ${outside ? "outside-month" : ""}
                ${key === today ? "calendar-today" : ""}">
                <div class="calendar-day-header">
                    <span>${date.getDate()}</span>
                    <button
                        type="button"
                        class="calendar-add"
                        data-calendar-date="${key}"
                        aria-label="Add event on ${key}">
                        +
                    </button>
                </div>
                ${holidays[key] ? `
                <div class="calendar-entry calendar-holiday"
                       title="${esc(holidays[key])}">
                       ${esc(holidays[key])}
                </div>
                ` : ""}
                ${dayEvents.map(event => `
                    <button
                        type="button"
                        class="calendar-entry calendar-event"
                        data-edit="events:${event.id}"
                        title="${esc(event.title)}">
                        <small>
                            ${new Date(event.event_date)
                                .toLocaleTimeString([], {
                                    hour: "numeric",
                                    minute: "2-digit"
                                })}
                        </small>
                        ${esc(event.title)}
                    </button>
                `).join("")}
                ${dayChores.map(chore => {
                    const overdue =
                        key < today &&
                        chore.status !== "Done";
                    return `
                        <button
                            type="button"
                            class="calendar-entry calendar-chore
                                ${overdue ? "calendar-overdue" : ""}
                                ${chore.status === "Done"
                                    ? "calendar-completed" : ""}"
                            data-edit="chores:${chore.id}"
                            title="${esc(chore.title)}">
                            ${chore.status === "Done" ? "✓ " : ""}
                            ${esc(chore.title)}
                        </button>
                    `;
                }).join("")}
            </div>
        `;
    }
    return `
        <section class="panel calendar-panel">
            <div class="calendar-toolbar">
                <h3>${monthLabel}</h3>
                <div class="calendar-controls">
                    <button
                        class="button"
                        data-calendar-nav="prev"
                        aria-label="Previous month">
                        ‹
                    </button>
                    <button
                        class="button"
                        data-calendar-nav="today">
                        Today
                    </button>
                    <button
                        class="button"
                        data-calendar-nav="next"
                        aria-label="Next month">
                        ›
                    </button>
                </div>
            </div>
            <div class="calendar-scroll">
                <div class="calendar-grid">
                    ${["Sun", "Mon", "Tue", "Wed",
                       "Thu", "Fri", "Sat"].map(day => `
                        <div class="calendar-weekday">
                            ${day}
                        </div>
                    `).join("")}
                    ${cells}
                </div>
            </div>
            <div class="calendar-legend">
                <span>
                    <i class="legend-holiday"></i> Holidays
                </span>
                <span>
                    <i class="legend-event"></i> Events
                </span>
                <span>
                    <i class="legend-chore"></i> Chores
                </span>
                <span>
                    <i class="legend-overdue"></i> Overdue
                </span>
            </div>
        </section>
    `;
}
async function calendarPage() {
    if (!requireHousehold()) return;
    const [events, chores] = await Promise.all([
        db("events"),
        db("chores")
    ]);
    if (!["calendar", "chores"].includes(currentTab)) {
        currentTab = "calendar";
    }
    const tabs = `
        <div class="tabs">
            <button
                class="tab ${currentTab === "calendar"
                    ? "active" : ""}"
                data-tab="calendar">
                Calendar
            </button>
            <button
                class="tab ${currentTab === "chores"
                    ? "active" : ""}"
                data-tab="chores">
                Chores
            </button>
        </div>
    `;
    if (currentTab === "calendar") {
        $("#pageContent").innerHTML =
            tabs +
            pageHead(
                "Household calendar",
                "Keep track of shared plans and household responsibilities.",
                "events",
                "Add event"
            ) +
            renderMonthCalendar(events, chores) +
            `<div style="height:18px"></div>` +
            panel(
                "Calendar events",
                tableView(events, [
                    ["title", "EVENT"],
                    ["event_date", "DATE",
                        r => fmtDate(r.event_date)],
                    ["location", "LOCATION"],
                    ["description", "DETAILS"]
                ], "events")
            );
    } else {
        $("#pageContent").innerHTML =
            tabs +
            pageHead(
                "Chore assignments",
                "Assign tasks, set due dates, and track completion.",
                "chores",
                "Add chore"
            ) +
            tableView(chores, [
                ["title", "CHORE"],
                ["assigned_to", "ASSIGNED TO",
                    r => esc(memberName(r.assigned_to))],
                ["due_date", "DUE",
                    r => r.due_date
                        ? new Date(
                            r.due_date + "T00:00:00"
                          ).toLocaleDateString()
                        : "Not set"],
                ["frequency", "REPEAT"],
                ["status", "STATUS",
                    r => choreStatus(r)]
            ], "chores");
    }
}

  async function shoppingPage(){
    if(!requireHousehold())return;
    const [items,moving,wishlist,purchases]=await Promise.all([db("shopping_items"),db("moving_items"),db("wishlist_links"),db("shopping_purchases")]);
    const tabs=[["shopping","Shopping"],["moving","Moving In"],["wishlist","Wishlist"]];
    let body="";
    if(currentTab==="shopping"){
      const rows=items.map(r=>({...r,_last:r.last_bought_by?memberName(r.last_bought_by):"Not purchased yet"}));
      body=pageHead("Shopping list","Track household supplies, who bought them last, and who plans to buy them next.","shopping_items","Add item")+tableView(rows,[["name","ITEM"],["quantity","QUANTITY / NOTES"],["_last","LAST BOUGHT BY"],["next_buyer","NEXT BUYER",r=>esc(memberName(r.next_buyer)||"Not assigned")],["status","STATUS",r=>`<span class="pill ${r.status==="Purchased"?"done":""}">${esc(r.status)}</span>`]],"shopping_items");
      body+=`<p class="tiny muted">Use Edit to assign the next buyer. Mark an item purchased to add it to the purchase history.</p><div style="height:18px"></div>${panel("Purchase history",listRows(purchases.slice(0,8),x=>`<div class="list-row"><div class="row-main"><b>${esc(x.item_name)}</b><small>${esc(x.quantity||"")} · Bought by ${esc(memberName(x.purchased_by))}</small></div><small class="muted">${fmtDate(x.purchased_at)}</small></div>`))}`;
    }else if(currentTab==="moving"){
      const done=moving.filter(x=>["Purchased","Packed"].includes(x.status)).length;
      body=pageHead("Moving-in checklist","Organize what your household needs by room.","moving_items","Add item")+`<div class="panel" style="margin-bottom:15px"><div class="panel-head"><h3>Checklist progress</h3><b>${moving.length?Math.round(done/moving.length*100):0}%</b></div><div class="progress"><span style="width:${moving.length?done/moving.length*100:0}%"></span></div></div>`+tableView(moving,[["name","ITEM"],["category","ROOM"],["assigned_to","ASSIGNED TO",r=>esc(memberName(r.assigned_to)||"Not assigned")],["status","STATUS"]],"moving_items");
    }else{
      body=pageHead("Shared wishlist","Keep useful links to items your household may want.","wishlist_links","Add link")+listRows(wishlist,x=>`<div class="list-row"><div class="row-main"><b>${esc(x.title)}</b><small>${esc(x.notes||x.url)}</small><a class="muted-link" href="${esc(x.url)}" target="_blank" rel="noopener">Open link ↗</a></div><div class="row-actions"><button class="small-btn" data-edit="wishlist_links:${x.id}">Edit</button><button class="small-btn" data-delete="wishlist_links:${x.id}">Delete</button></div></div>`);
    }
    $("#pageContent").innerHTML=`<div class="tabs">${tabs.map(([id,n])=>`<button class="tab ${currentTab===id?"active":""}" data-tab="${id}">${n}</button>`).join("")}</div>${body}`;
  }
  async function communicationPage(){
    if(!requireHousehold())return;
    const [ann,sug,msg]=await Promise.all(["announcements","suggestions","messages"].map(db));
    $("#pageContent").innerHTML=`<div class="tabs">${[["messages","Messages"],["announcements","Announcements"],["suggestions","Suggestions"]].map(([id,n])=>`<button class="tab ${currentTab===id?"active":""}" data-tab="${id}">${n}</button>`).join("")}</div>
    ${currentTab==="announcements"?pageHead("Announcements","Important updates for everyone in the household.","announcements","Post announcement")+listRows(ann,x=>`<div class="list-row"><div class="row-main"><b>${esc(x.title)}</b><small>${esc(x.body)} · ${fmtDate(x.created_at)}</small></div><div class="row-actions"><button class="small-btn" data-edit="announcements:${x.id}">Edit</button><button class="small-btn" data-delete="announcements:${x.id}">Delete</button></div></div>`):
    currentTab==="suggestions"?pageHead("Suggestions","Share ideas to make your household work better.","suggestions","Add suggestion")+listRows(sug,x=>`<div class="list-row"><div class="row-main"><b>${esc(x.title)}</b><small>${esc(x.anonymous?"Anonymous":memberName(x.created_by))} · ${esc(x.body||"")}</small></div><div class="row-actions">${x.created_by===user.id?`<button class="small-btn" data-delete="suggestions:${x.id}">Delete</button>`:""}</div></div>`):
    `<div class="page-heading"><div><h3>Household messages</h3><p>Messages are visible to household members.</p></div></div><div class="chat-box" id="chatBox">${msg.slice().reverse().map(x=>`<div class="chat-message ${x.created_by===user.id?"mine":""}">${esc(x.body)}<small>${esc(memberName(x.created_by))} · ${fmtDate(x.created_at)}</small></div>`).join("")||empty("No messages yet. Start the conversation.")}</div><form id="chatForm" class="inline-form"><input name="body" placeholder="Write a message..." required><button class="primary">Send</button></form>`}`;
  }
async function expensesPage() {
    if (!requireHousehold()) return;
    const rows = await db("expenses");
    rows.sort((a, b) =>
        String(b.expense_date).localeCompare(
            String(a.expense_date)
        )
    );
    const months = [...new Set(
        rows.filter(x => x.expense_date)
            .map(x => x.expense_date.slice(0, 7))
    )].sort().reverse();
    $("#pageContent").innerHTML =
        pageHead(
            "Household expenses",
            "Keep a shared record of household spending.",
            "expenses",
            "Add expense"
        ) + `
        <div class="grid stats">
            <div class="stat">
                <small>Total recorded expenses</small>
                <strong id="filteredExpenseTotal">$0.00</strong>
            </div>
            <div class="stat">
                <small>Number of expenses</small>
                <strong id="filteredExpenseCount">0</strong>
            </div>
            <div class="stat">
                <small>Household members</small>
                <strong>${members.length}</strong>
            </div>
        </div>
        <section class="panel expense-filter-panel">
            <div class="expense-filters">
                <input
                    id="expenseSearch"
                    type="search"
                    placeholder="Search expenses..."
                    aria-label="Search expenses">
                <select id="expenseMemberFilter"
                    aria-label="Filter by roommate">
                    <option value="">All roommates</option>
                    ${members.map(m => `
                        <option value="${m.user_id}">
                            ${esc(m.display_name)}
                        </option>
                    `).join("")}
                </select>
                <select id="expenseCategoryFilter"
                    aria-label="Filter by category">
                    <option value="">All categories</option>
                    ${[
                        "Groceries", "Utilities",
                        "Supplies", "Furniture", "Other"
                    ].map(c => `
                        <option value="${c}">${c}</option>
                    `).join("")}
                </select>
                <select id="expenseMonthFilter"
                    aria-label="Filter by month">
                    <option value="">All months</option>
                    ${months.map(m => `
                        <option value="${m}">
                            ${new Date(m + "-01T00:00:00")
                                .toLocaleDateString([], {
                                    month: "long",
                                    year: "numeric"
                                })}
                        </option>
                    `).join("")}
                </select>
                <button class="button"
                    id="clearExpenseFilters">
                    Clear
                </button>
            </div>
        </section>
        <div id="filteredExpenseTable"></div>
    `;
    $("#expenseSearch").addEventListener(
        "input", filterExpenses
    );
    [
        "#expenseMemberFilter",
        "#expenseCategoryFilter",
        "#expenseMonthFilter"
    ].forEach(selector => {
        $(selector).addEventListener(
            "change", filterExpenses
        );
    });
    $("#clearExpenseFilters").addEventListener(
        "click", () => {
            $("#expenseSearch").value = "";
            $("#expenseMemberFilter").value = "";
            $("#expenseCategoryFilter").value = "";
            $("#expenseMonthFilter").value = "";
            filterExpenses();
        }
    );
    filterExpenses();
}
function filterExpenses() {
    const search = $("#expenseSearch")
        .value.trim().toLowerCase();
    const member = $("#expenseMemberFilter").value;
    const category = $("#expenseCategoryFilter").value;
    const month = $("#expenseMonthFilter").value;
    const rows = (cached.expenses || []).filter(x => {
        const matchesSearch = [
            x.description,
            x.notes,
            x.category,
            memberName(x.paid_by)
        ].some(value =>
            String(value || "")
                .toLowerCase().includes(search)
        );
        return matchesSearch &&
            (!member || x.paid_by === member) &&
            (!category || x.category === category) &&
            (!month || x.expense_date?.startsWith(month));
    });
    const total = rows.reduce(
        (sum, x) => sum + Number(x.amount || 0), 0
    );
    $("#filteredExpenseTotal").textContent =
        "$" + total.toFixed(2);
    $("#filteredExpenseCount").textContent =
        rows.length;
    $("#filteredExpenseTable").innerHTML =
        tableView(rows, [
            ["description", "DESCRIPTION"],
            ["amount", "AMOUNT",
                r => `$${Number(r.amount).toFixed(2)}`],
            ["paid_by", "PAID BY",
                r => esc(memberName(r.paid_by))],
            ["category", "CATEGORY"],
            ["expense_date", "DATE",
                r => r.expense_date
                    ? new Date(
                        r.expense_date + "T00:00:00"
                    ).toLocaleDateString()
                    : "Not set"]
        ], "expenses");
}

const sum = rows.reduce(
    (a, x) => a + Number(x.amount || 0), 0
);
    $("#pageContent").innerHTML=pageHead("Household expenses","Keep a shared record of household spending.","expenses","Add expense")+`<div class="grid stats"><div class="stat"><small>Total recorded expenses</small><strong>$${sum.toFixed(2)}</strong></div><div class="stat"><small>Number of expenses</small><strong>${rows.length}</strong></div><div class="stat"><small>Household members</small><strong>${members.length}</strong></div></div>`+tableView(rows,[["description","DESCRIPTION"],["amount","AMOUNT",r=>`$${Number(r.amount).toFixed(2)}`],["paid_by","PAID BY",r=>esc(memberName(r.paid_by)||"Not assigned")],["category","CATEGORY"],["expense_date", "DATE", r =>
    r.expense_date
        ? new Date(r.expense_date + "T00:00:00")
            .toLocaleDateString()
        : "Not set"
]],"expenses");
  }
  async function householdPage(){
    const contacts=household?await db("household_contacts"):[];
    if(!household){
      $("#pageContent").innerHTML=`<div class="grid two-col"><section class="panel"><h3>Create a household</h3><p class="muted">Start a shared space and invite roommates with a household code.</p><form id="createHousehold" class="stack"><label>Household name<input name="name" placeholder="e.g. Maple Street House" required></label><label>Location (optional)<input name="location" placeholder="Building or neighborhood"></label><button class="primary">Create household</button></form></section><section class="panel"><h3>Join a household</h3><p class="muted">Enter the invite code shared by your roommate.</p><form id="joinHousehold" class="stack"><label>Invite code<input name="code" placeholder="Enter code" required></label><button class="primary">Join household</button></form></section></div>`;
      return;
    }
    $("#pageContent").innerHTML=`<div class="grid two-col"><section class="panel"><div class="panel-head"><h3>Household overview</h3></div><p><b>${esc(household.name)}</b></p><p class="muted">${esc(household.location||"No location added")}</p><p class="tiny muted">Invite code</p><div class="inline-form"><input readonly value="${esc(household.invite_code)}" id="inviteCode"><button class="button" id="copyCode">Copy</button></div><p class="tiny muted">Share this code only with people you want to add to your household.</p></section>
    <section class="panel"><h3>Members</h3>${listRows(members,m=>`<div class="list-row"><div class="avatar">${esc((m.display_name||"U").charAt(0).toUpperCase())}</div><div class="row-main"><b>${esc(m.display_name||"Roommate")}</b><small>${esc(m.role||"member")}</small></div></div>`)}</section></div>
    <div style="height:16px"></div>${pageHead("Household contacts","Useful contacts such as your RA, maintenance, or housing office.","household_contacts","Add contact")}${tableView(contacts,[["name","NAME"],["role","ROLE"],["phone","PHONE"],["email","EMAIL"],["notes","NOTES"]],"household_contacts")}
    <div class="panel" style="margin-top:16px"><h3>Household details</h3><p class="muted tiny">To change the household name or location, use the edit controls below.</p><button class="button" id="editHousehold">Edit household details</button></div>`;
  }
  function settingsPage(){
    $("#pageContent").innerHTML=`<div class="grid settings-grid"><section class="panel"><h3>My profile</h3><form id="profileForm" class="stack"><label>Full name<input name="full_name" value="${esc(profile?.full_name||"")}" required></label><label>Email<input value="${esc(user.email)}" disabled></label><button class="primary">Save profile</button></form></section><section class="panel"><h3>Account</h3><p class="muted">Signed in as ${esc(user.email)}.</p><button class="button" id="resetPassword">Send password reset email</button><p class="tiny muted">Notification preferences and household rules can be added to this section as your project develops.</p></section></div>`;
  }
  function openForm(table,row=null){
    if(!requireHousehold())return;
    dialogTable=table;editingId=row?.id||null;const spec=tableLabels[table];$("#dialogTitle").textContent=(row?"Edit ":"Add ")+spec.title.toLowerCase();$("#dialogFields").innerHTML=spec.fields.map(([key,label,type,required,opts])=>{
      const val=row?.[key]??(key==="status"?(table==="chores"?"To do":table==="shopping_items"||table==="moving_items"?"Needed":""):"");
      let field="";
      if(type==="member")field=`<select name="${key}"><option value="">Not assigned</option>${members.map(m=>`<option value="${m.user_id}" ${val===m.user_id?"selected":""}>${esc(m.display_name)}</option>`).join("")}</select>`;
      else if(type==="select")field=`<select name="${key}">${(opts||[]).map(o=>`<option ${val===o?"selected":""}>${esc(o)}</option>`).join("")}</select>`;
      else if(type==="textarea")field=`<textarea name="${key}">${esc(val)}</textarea>`;
      else if(type==="checkbox")field=`<input name="${key}" type="checkbox" ${val?"checked":""}>`;
      else field=`<input name="${key}" type="${type}" value="${esc(val)}" ${required?"required":""} ${type==="number"?'min="0" step="0.01"':""}>`;
      return `<label class="${type==="textarea"?"wide":""}">${label}${field}</label>`;
    }).join("");
    $("#itemDialog").showModal();
  }
  async function submitItem(form){
    const data=Object.fromEntries(new FormData(form).entries());
    for(const [k,v] of Object.entries(data)){if(k==="amount")data[k]=Number(v);if(k==="anonymous")data[k]=true;}
    if(dialogTable==="suggestions")data.created_by=user.id;
    if(dialogTable==="messages")data.created_by=user.id;
    if(dialogTable==="shopping_items"&&data.status==="Purchased"&&!editingId){data.last_bought_by=user.id;}
    if(dialogTable==="chores"&&data.status==="Done")data.completed_at=new Date().toISOString();
    try{await save(dialogTable,data,editingId);$("#itemDialog").close();toast("Saved successfully.");await render()}catch(e){toast(e.message||"Could not save item.")};
  }
  async function handleDelete(table,id){if(!confirm("Delete this item?"))return;try{await remove(table,id);toast("Deleted.");await render()}catch(e){toast(e.message)}}
  async function markPurchased(id){
    try{
      const item=(cached.shopping_items||[]).find(x=>x.id===id);if(!item)return;
      const {error}=await supabase.from("shopping_items").update({status:"Purchased",last_bought_by:user.id,purchased_at:new Date().toISOString()}).eq("id",id);
      if(error)throw error;
      await supabase.from("shopping_purchases").insert({household_id:household.id,item_name:item.name,quantity:item.quantity||"",purchased_by:user.id});
      toast("Marked as purchased and added to purchase history.");await render();
    }catch(e){toast(e.message)}
  }
  async function loadHousehold(){
    const {data:mem}=await supabase.from("household_members").select("household_id,role").eq("user_id",user.id).limit(1).maybeSingle();
    if(mem){const {data:h}=await supabase.from("households").select("*").eq("id",mem.household_id).single();household=h;await loadMembers()}
    else household=null;
  }
  async function loadMembers(){
    if(!household)return;
    const {data:rows}=await supabase.from("household_members").select("user_id,role,profiles(full_name)").eq("household_id",household.id);
    members=(rows||[]).map(x=>({user_id:x.user_id,role:x.role,display_name:x.profiles?.full_name||"Roommate"}));
  }
  async function loadProfile(){const {data}=await supabase.from("profiles").select("*").eq("id",user.id).maybeSingle();profile=data||{full_name:user.email?.split("@")[0]};}
  async function afterLogin(session){
    user=session.user;await loadProfile();await loadHousehold();
    $("#authScreen").classList.add("hidden");$("#app").classList.remove("hidden");
    $("#userName").textContent=profile.full_name||"User";$("#userEmail").textContent=user.email;$("#userAvatar").textContent=(profile.full_name||"U").charAt(0).toUpperCase();
    $("#todayLabel").textContent=new Date().toLocaleDateString([], {weekday:"short",month:"short",day:"numeric"});
    await render();
  }
  function authMessage(t){$("#authMessage").textContent=t}
  async function init(){
    if(!config.SUPABASE_URL||!config.SUPABASE_ANON_KEY||config.SUPABASE_URL.includes("YOUR-PROJECT")){
      $("#authMessage").textContent="Setup needed: copy config.example.js to config.js and add your Supabase project URL and anon key.";return;
    }
    supabase=window.supabase.createClient(config.SUPABASE_URL,config.SUPABASE_ANON_KEY);
    const {data:{session}}=await supabase.auth.getSession();if(session)await afterLogin(session);
    supabase.auth.onAuthStateChange((_event,s)=>{if(s)afterLogin(s);else{user=null;$("#app").classList.add("hidden");$("#authScreen").classList.remove("hidden")}});
  }
// Dark mode button listener
$("#themeToggle").addEventListener("click", toggleTheme);

// Notification bell listener
$("#notificationToggle").addEventListener("click", () => {
    const panel = $("#notificationPanel");
    panel.classList.toggle("hidden");
    $("#notificationToggle").setAttribute(
        "aria-expanded",
        String(!panel.classList.contains("hidden"))
    );
});
// Notification navigation listener
document.addEventListener("click", async e => {
    const notification = e.target.closest(
        "[data-notification-page]"
    );
    if (notification && household) {
        currentPage = notification.dataset.notificationPage;
        currentTab = notification.dataset.notificationTab;
        $("#notificationPanel").classList.add("hidden");
        $("#notificationToggle").setAttribute(
            "aria-expanded", "false"
        );
        await render();
        return;
    }
    if (!e.target.closest("#notificationWrap")) {
        $("#notificationPanel").classList.add("hidden");
        $("#notificationToggle").setAttribute(
            "aria-expanded", "false"
        );
    }
});
// Existing application click listener
document.addEventListener("click", async e => {
    // Calendar month navigation
    const calendarNav = e.target.closest(
        "[data-calendar-nav]"
    );
    if (calendarNav) {
        const action = calendarNav.dataset.calendarNav;
        if (action === "prev") {
            calendarMonth.setMonth(
                calendarMonth.getMonth() - 1
            );
        }
        if (action === "next") {
            calendarMonth.setMonth(
                calendarMonth.getMonth() + 1
            );
        }
        if (action === "today") {
            calendarMonth = new Date();
            calendarMonth.setDate(1);
        }
        await render();
        return;
    }
    // Add an event directly from a calendar date
    const calendarDate = e.target.closest(
        "[data-calendar-date]"
    );
    if (calendarDate && household) {
        openForm("events");
        const dateInput = $(
            '#dialogFields input[name="event_date"]'
        );
        if (dateInput) {
            dateInput.value =
                calendarDate.dataset.calendarDate + "T12:00";
        }
        return;
    }
    // Page navigation
    const page = e.target.closest("[data-page]");
    if (page) {
      currentPage = page.dataset.page;
      if (page.dataset.targetTab) {
          currentTab = page.dataset.targetTab;
      }
      $("#sidebar").classList.remove("open");
      await render();
      return;
    }
    // Tab navigation
    const tab = e.target.closest("[data-tab]");
    if (tab) {
      currentTab = tab.dataset.tab;
      await render();
      return;
    }
    // Add item
    const add = e.target.closest("[data-add]");
    if (add) {
      openForm(add.dataset.add);
      return;
    }
    // Edit item
    const edit = e.target.closest("[data-edit]");
    if (edit) {
      const [table, id] = edit.dataset.edit.split(":");
      openForm(
        table,
        (cached[table] || []).find(x => x.id === id)
      );
      return;
    }
    // Delete item
    const del = e.target.closest("[data-delete]");
    if (del) {
      const [table, id] = del.dataset.delete.split(":");
      await handleDelete(table, id);
      return;
    }
    // Mark item as purchased
    const purchased = e.target.closest("[data-purchased]");
    if (purchased) {
      await markPurchased(purchased.dataset.purchased);
      return;
    }
  });

  // Add purchase action to shopping table rows after rendering.
  const observer=new MutationObserver(()=>{$$("#pageContent tr").forEach(tr=>{const edit=tr.querySelector('[data-edit^="shopping_items:"]');if(edit&&!tr.querySelector("[data-purchased]")){const id=edit.dataset.edit.split(":")[1];const status=tr.children[4]?.textContent;if(status==="Purchased")return;const b=document.createElement("button");b.className="small-btn";b.textContent="Purchased";b.dataset.purchased=id;tr.querySelector(".row-actions").prepend(b)}})});
  observer.observe($("#pageContent"),{childList:true,subtree:true});
  $("#authForm").addEventListener("submit",async e=>{e.preventDefault();const email=$("#authEmail").value.trim(),password=$("#authPassword").value,name=$("#authName").value.trim();$("#authSubmit").disabled=true;try{
    if(authMode==="signup"){const {data,error}=await supabase.auth.signUp({email,password,options:{data:{full_name:name}}});if(error)throw error;if(data.session){await supabase.from("profiles").upsert({id:data.user.id,full_name:name});authMessage("Account created.");}else authMessage("Check your email to confirm your account, then log in.");}
    else{const {error}=await supabase.auth.signInWithPassword({email,password});if(error)throw error;}
  }catch(err){authMessage(err.message)}finally{$("#authSubmit").disabled=false}});
  $$("[data-auth-tab]").forEach(b=>b.addEventListener("click",()=>{authMode=b.dataset.authTab;$$("[data-auth-tab]").forEach(x=>x.classList.toggle("active",x===b));$("#nameWrap").classList.toggle("hidden",authMode!=="signup");$("#authSubmit").textContent=authMode==="signup"?"Create account":"Log in";$("#authPassword").autocomplete=authMode==="signup"?"new-password":"current-password";authMessage("")}));
  $("#logoutBtn").addEventListener("click",()=>supabase.auth.signOut());
  $("#menuToggle").addEventListener("click",()=>$("#sidebar").classList.toggle("open"));
  $("#dialogClose").addEventListener("click",()=>$("#itemDialog").close());$("#dialogCancel").addEventListener("click",()=>$("#itemDialog").close());
  $("#itemForm").addEventListener("submit",e=>{e.preventDefault();submitItem(e.currentTarget)});
  $("#pageContent").addEventListener("submit",async e=>{
    if(e.target.id==="createHousehold"){e.preventDefault();const d=Object.fromEntries(new FormData(e.target));try{const {data,error}=await supabase.rpc("create_household",{household_name:d.name,household_location:d.location||null});if(error)throw error;await loadHousehold();toast("Household created.");await render()}catch(err){toast(err.message)}}
    if(e.target.id==="joinHousehold"){e.preventDefault();const d=Object.fromEntries(new FormData(e.target));try{const {error}=await supabase.rpc("join_household",{invite_code_input:d.code.trim().toUpperCase()});if(error)throw error;await loadHousehold();toast("You joined the household.");await render()}catch(err){toast(err.message)}}
    if(e.target.id==="chatForm"){e.preventDefault();try{await save("messages",{body:new FormData(e.target).get("body"),created_by:user.id});await render()}catch(err){toast(err.message)}}
    if(e.target.id==="profileForm"){e.preventDefault();const full_name=new FormData(e.target).get("full_name");try{const {error}=await supabase.from("profiles").upsert({id:user.id,full_name});if(error)throw error;profile={...profile,full_name};$("#userName").textContent=full_name;toast("Profile updated.")}catch(err){toast(err.message)}}
  });
  $("#pageContent").addEventListener("click",async e=>{
    if(e.target.id==="copyCode"){await navigator.clipboard.writeText($("#inviteCode").value);toast("Invite code copied.");}
    if(e.target.id==="editHousehold"){const name=prompt("Household name",household.name);if(name===null)return;const location=prompt("Location",household.location||"");const {error}=await supabase.from("households").update({name,location}).eq("id",household.id);if(error)toast(error.message);else{await loadHousehold();await render();toast("Household updated.")}}
    if(e.target.id==="resetPassword"){const {error}=await supabase.auth.resetPasswordForEmail(user.email);toast(error?error.message:"Password reset email sent.");}
  });
  init();
})();
