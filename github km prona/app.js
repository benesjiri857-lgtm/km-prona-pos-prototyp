// ============================================================================
// KM-PRONA TO-BE Prototyp (Ú6)
// Datový model odpovídá analytickému zadání Ú5:
// Stojan, Tankovani, Transakce, Polozka_Nakupu, Uctenka, Zapis_Nezaplaceni
// ============================================================================

const STORAGE_KEY = "km_prona_tobe_db_v1";
const PREAUTH_LIMIT = 3000;

function createInitialState() {
  return {
    stojany: [
      { stojan_id: 1, cislo_stojanu: 1, ma_opt: true, stav: "VOLNY" },
      { stojan_id: 2, cislo_stojanu: 2, ma_opt: true, stav: "VOLNY" },
      { stojan_id: 3, cislo_stojanu: 3, ma_opt: false, stav: "VOLNY" },
      { stojan_id: 4, cislo_stojanu: 4, ma_opt: false, stav: "VOLNY" }
    ],
    tankovani: [],
    transakce: [],
    polozky_nakupu: [],
    uctenky: [],
    zapisy_nezaplaceni: [],
    audit_log: [
      `[${nowTime()}] Systém KM-PRONA TO-BE inicializován. Všechny stojany jsou VOLNÉ.`
    ]
  };
}

let db = loadState();

// Stav aktuální relace na OPT
let optSession = {
  stojan_id: null,
  tankovani_id: null,
  transakce_id: null,
  auth_code: null,
  fuel_name: "Natural 95",
  price_per_l: 36.90,
  last_receipt: null
};

// Stav aktuálního košíku na POS
let posSession = {
  selected_tankovani_id: null,
  shop_items: [] // { ean, nazev, mnozstvi, jednotkova_cena, dph }
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : createInitialState();
  } catch (e) {
    return createInitialState();
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  renderAll();
}

function logEvent(msg) {
  db.audit_log.unshift(`[${nowTime()}] ${msg}`);
}

function nowTime() {
  return new Date().toLocaleTimeString("cs-CZ");
}

function nowISO() {
  return new Date().toLocaleString("cs-CZ");
}

function generateUUID(prefix) {
  return `${prefix}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
}

function formatCZK(val) {
  return `${Number(val).toFixed(2).replace(".", ",")} Kč`;
}

// Maskování / pseudo-hashování čísla dokladu dle NFR-02 (GDPR)
function maskDocumentId(rawId) {
  const clean = rawId.trim();
  if (clean.length <= 3) return "***";
  return `ENC-${clean.slice(0, 2)}****${clean.slice(-2)}`;
}

// ============================================================================
// NAVIGACE MEZI ZÁLOŽKAMI
// ============================================================================
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
  });
});

document.getElementById("btn-reset-demo").addEventListener("click", () => {
  db = createInitialState();
  optSession = {
    stojan_id: null,
    tankovani_id: null,
    transakce_id: null,
    auth_code: null,
    fuel_name: "Natural 95",
    price_per_l: 36.90,
    last_receipt: null
  };
  posSession = { selected_tankovani_id: null, shop_items: [] };
  resetOptUI();
  hidePosExceptionUI();
  saveState();
});

// ============================================================================
// 1. VENKOVNÍ PLATEBNÍ TERMINÁL U STOJANU (OPT - UC-01, ST-01, ST-02)
// ============================================================================
const optSlider = document.getElementById("opt-liters-slider");
const optFuelSelect = document.getElementById("opt-fuel-select");

function updateOptMeterDisplay() {
  const liters = parseFloat(optSlider.value);
  const amount = Math.round(liters * optSession.price_per_l * 100) / 100;
  document.getElementById("opt-liters-display").textContent = `${liters.toFixed(2)} l`;
  document.getElementById("opt-amount-display").textContent = formatCZK(amount);
}

optSlider.addEventListener("input", updateOptMeterDisplay);

document.querySelectorAll(".preset-liters").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.amount) {
      const targetAmount = parseFloat(btn.dataset.amount);
      optSlider.value = (targetAmount / optSession.price_per_l).toFixed(2);
    } else if (btn.dataset.liters) {
      optSlider.value = btn.dataset.liters;
    }
    updateOptMeterDisplay();
  });
});

// ST-01: Pre-autorizace karty a odemčení stojanu
document.getElementById("btn-opt-auth").addEventListener("click", () => {
  const stojanId = parseInt(document.getElementById("opt-pump-select").value, 10);
  const cardSim = document.getElementById("opt-card-sim").value;
  const [fuelName, priceStr] = optFuelSelect.value.split("|");
  const stojan = db.stojany.find((s) => s.stojan_id === stojanId);
  const feedback = document.getElementById("opt-feedback");
  feedback.innerHTML = "";

  if (!stojan || stojan.stav !== "VOLNY") {
    feedback.innerHTML = `<div class="alert alert-danger">Stojan č. ${stojanId} není volný (aktuální stav: ${stojan.stav}).</div>`;
    return;
  }

  // Ošetření chyb ST-01 (DECLINED nebo TIMEOUT) -> NFR-02: neukládáme PAN/PIN
  if (cardSim === "DECLINED") {
    const txId = generateUUID("TX");
    db.transakce.unshift({
      transakce_id: txId,
      tankovani_id: null,
      celkova_castka: PREAUTH_LIMIT,
      metoda: "KARTA_OPT",
      stav: "ZAMITNUTO",
      auth_kod: "N/A",
      cas: nowISO(),
      id_obsluhy: null
    });
    logEvent(`ST-01 [OPT Stojan ${stojanId}]: Pre-autorizace zamítnuta (DECLINED). Stojan zůstává uzamčen.`);
    feedback.innerHTML = `<div class="alert alert-danger"><strong>Karta zamítnuta (DECLINED)!</strong><br>Nedostatek prostředků. Stojan zůstává uzamčen. Využijte prosím pokladnu v prodejně.</div>`;
    saveState();
    return;
  }

  if (cardSim === "TIMEOUT") {
    logEvent(`ST-01 [OPT Stojan ${stojanId}]: Timeout platební brány (> 5 s). Stojan uzamčen.`);
    feedback.innerHTML = `<div class="alert alert-warning"><strong>Chyba komunikace s platební bránou (Timeout).</strong><br>Stojan zůstal uzamčen, žádná částka nebyla blokována.</div>`;
    return;
  }

  // Schválená pre-autorizace
  const authCode = `AUTH-${Math.floor(100000 + Math.random() * 900000)}`;
  const tankId = generateUUID("TNK");
  const txId = generateUUID("TX");

  stojan.stav = "TANKUJE";
  optSession = {
    stojan_id: stojanId,
    tankovani_id: tankId,
    transakce_id: txId,
    auth_code: authCode,
    fuel_name: fuelName,
    price_per_l: parseFloat(priceStr),
    last_receipt: null
  };

  db.tankovani.unshift({
    tankovani_id: tankId,
    stojan_id: stojanId,
    typ_paliva: fuelName,
    objem_l: 0,
    cena_l: optSession.price_per_l,
    celkova_cena: 0,
    cas_start: nowISO(),
    cas_konec: null,
    spz: null,
    foto_url: null,
    rezim: "OPT"
  });

  db.transakce.unshift({
    transakce_id: txId,
    tankovani_id: tankId,
    celkova_castka: PREAUTH_LIMIT,
    metoda: "KARTA_OPT",
    stav: "PREAUTH",
    auth_kod: authCode,
    cas: nowISO(),
    id_obsluhy: null
  });

  logEvent(`ST-01 [OPT Stojan ${stojanId}]: Pre-autorizace ${PREAUTH_LIMIT} Kč schválena (${authCode}). Stojan ODEMČEN.`);

  document.getElementById("opt-active-pump").textContent = stojanId;
  document.getElementById("opt-auth-code").textContent = authCode;
  document.getElementById("opt-step-1").classList.add("hidden");
  document.getElementById("opt-step-2").classList.remove("hidden");
  updateOptMeterDisplay();
  saveState();
});

// ST-02: Zavěšení pistole -> automatické zaúčtování skutečné částky
document.getElementById("btn-opt-hangup").addEventListener("click", () => {
  const liters = parseFloat(optSlider.value);
  const actualAmount = Math.round(liters * optSession.price_per_l * 100) / 100;
  const releasedAmount = Math.max(0, PREAUTH_LIMIT - actualAmount);

  const stojan = db.stojany.find((s) => s.stojan_id === optSession.stojan_id);
  const tank = db.tankovani.find((t) => t.tankovani_id === optSession.tankovani_id);
  const tx = db.transakce.find((t) => t.transakce_id === optSession.transakce_id);

  if (tank) {
    tank.objem_l = liters;
    tank.celkova_cena = actualAmount;
    tank.cas_konec = nowISO();
  }

  if (tx) {
    tx.celkova_castka = actualAmount;
    tx.stav = "ZAPLACENO";
    tx.cas = nowISO();
  }

  if (stojan) {
    stojan.stav = "VOLNY";
  }

  optSession.last_receipt = {
    transakce_id: optSession.transakce_id,
    stojan: optSession.stojan_id,
    palivo: optSession.fuel_name,
    litry: liters,
    cena_l: optSession.price_per_l,
    celkem: actualAmount,
    auth_kod: optSession.auth_code
  };

  logEvent(`ST-02 [OPT Stojan ${optSession.stojan_id}]: Zavěšena pistole. Zaúčtováno ${formatCZK(actualAmount)}, uvolněno ${formatCZK(releasedAmount)} z blokace.`);

  document.getElementById("opt-final-charged").textContent = formatCZK(actualAmount);
  document.getElementById("opt-final-released").textContent = formatCZK(releasedAmount);
  document.getElementById("opt-step-2").classList.add("hidden");
  document.getElementById("opt-step-3").classList.remove("hidden");
  saveState();
});

function issueOptReceipt(format) {
  if (!optSession.last_receipt) return;
  const r = optSession.last_receipt;
  const docNum = `OPT-${Date.now().toString().slice(-6)}`;
  const qrUrl = format === "QR_OPT" ? `https://uctenky.km-prona.cz/q/${docNum}` : null;

  db.uctenky.unshift({
    uctenka_id: generateUUID("RCT"),
    transakce_id: r.transakce_id,
    cislo_dokladu: docNum,
    format: format,
    qr_url: qrUrl,
    cas_vystaveni: nowISO()
  });

  const out = document.getElementById("opt-receipt-output");
  out.classList.remove("hidden");
  out.innerHTML = `
    <strong>DAŇOVÝ DOKLAD č. ${docNum} (${format === "QR_OPT" ? "Digitální QR" : "Papírový tisk"})</strong><br>
    KM-PRONA a.s. | Stojan č. ${r.stojan}<br>
    ${r.palivo}: ${r.litry.toFixed(2)} l × ${formatCZK(r.cena_l)}<br>
    <strong>CELKEM UHRAZENO KARTU: ${formatCZK(r.celkem)}</strong><br>
    Auth kód: ${r.auth_kod}<br>
    ${qrUrl ? `<em>QR odkaz: ${qrUrl}</em>` : "<em>Doklad vytištěn na terminálu OPT.</em>"}
  `;

  logEvent(`OPT Účtenka ${docNum} vystavena ve formátu ${format}.`);
  saveState();
}

document.getElementById("btn-opt-receipt-print").addEventListener("click", () => issueOptReceipt("TISK_OPT"));
document.getElementById("btn-opt-receipt-qr").addEventListener("click", () => issueOptReceipt("QR_OPT"));

function resetOptUI() {
  document.getElementById("opt-step-1").classList.remove("hidden");
  document.getElementById("opt-step-2").classList.add("hidden");
  document.getElementById("opt-step-3").classList.add("hidden");
  document.getElementById("opt-receipt-output").classList.add("hidden");
  document.getElementById("opt-feedback").innerHTML = "";
}

document.getElementById("btn-opt-new").addEventListener("click", resetOptUI);

// ============================================================================
// 2. POKLADNA OBSLUHY (POS - UC-02, UC-03, ST-03, ST-04)
// ============================================================================
function simulatePosFueling(stojanId, spz, liters, fuelName, pricePerL) {
  const stojan = db.stojany.find((s) => s.stojan_id === stojanId);
  if (stojan.stav !== "VOLNY") {
    alert(`Stojan č. ${stojanId} již má neuhrazené tankování!`);
    return;
  }

  const total = Math.round(liters * pricePerL * 100) / 100;
  const tankId = generateUUID("TNK");

  stojan.stav = "CEKA_NA_PLATBU";
  db.tankovani.unshift({
    tankovani_id: tankId,
    stojan_id: stojanId,
    typ_paliva: fuelName,
    objem_l: liters,
    cena_l: pricePerL,
    celkova_cena: total,
    cas_start: nowISO(),
    cas_konec: nowISO(),
    spz: spz,
    foto_url: spz ? `anpr://cam-stojan-${stojanId}/${spz.replace(/\s+/g, "")}.jpg` : null,
    rezim: "POS"
  });

  logEvent(`ST-03 [Stojan ${stojanId}]: Dokončeno tankování ${liters.toFixed(2)} l (${formatCZK(total)}). ANPR SPZ: ${spz || "NEČITELNÁ / OFFLINE"}.`);
  saveState();
}

document.getElementById("btn-sim-pump3").addEventListener("click", () => {
  simulatePosFueling(3, "4H2 8819", 38.50, "Diesel", 35.50);
});

// Scénář AC-03 & AC-04: Stojan 4, palivo 1 000 Kč
document.getElementById("btn-sim-pump4").addEventListener("click", () => {
  const liters = +(1000 / 36.90).toFixed(2);
  simulatePosFueling(4, "6H9 1204", liters, "Natural 95", 36.90);
});

// Scénář výpadku kamery (UC-02 alternativní scénář)
document.getElementById("btn-sim-nocam").addEventListener("click", () => {
  simulatePosFueling(3, null, 25.00, "Natural 95", 36.90);
});

function selectTankovaniForPos(tankId) {
  posSession.selected_tankovani_id = tankId;
  hidePosExceptionUI();
  document.getElementById("pos-feedback").innerHTML = "";
  renderAll();
}

// Přidání položky ze shopu (FR-05)
document.querySelectorAll(".add-shop-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    const ean = btn.dataset.ean;
    const existing = posSession.shop_items.find((i) => i.ean === ean);
    if (existing) {
      existing.mnozstvi += 1;
    } else {
      posSession.shop_items.push({
        ean: ean,
        nazev: btn.dataset.name,
        mnozstvi: 1,
        jednotkova_cena: parseFloat(btn.dataset.price),
        dph: parseInt(btn.dataset.dph, 10)
      });
    }
    renderAll();
  });
});

// Odebrání položek na 1 klik (UC-02 alternativní scénář)
document.getElementById("btn-pos-clear-cart").addEventListener("click", () => {
  posSession.selected_tankovani_id = null;
  posSession.shop_items = [];
  hidePosExceptionUI();
  document.getElementById("pos-feedback").innerHTML = "";
  renderAll();
});

function calculatePosTotal() {
  let total = 0;
  const tank = db.tankovani.find((t) => t.tankovani_id === posSession.selected_tankovani_id);
  if (tank) total += tank.celkova_cena;
  posSession.shop_items.forEach((item) => {
    total += item.mnozstvi * item.jednotkova_cena;
  });
  return Math.round(total * 100) / 100;
}

// Zpracování platby na POS (ST-04)
function processPosPayment(method) {
  const total = calculatePosTotal();
  const feedback = document.getElementById("pos-feedback");
  feedback.innerHTML = "";

  if (total <= 0) {
    feedback.innerHTML = `<div class="alert alert-warning">Košík je prázdný. Vyberte stojan nebo zboží ze shopu.</div>`;
    return;
  }

  const cardSim = document.getElementById("pos-card-sim").value;
  if (method === "KARTA_POS" && cardSim === "DECLINED") {
    logEvent(`ST-04 [POS]: Platba kartou na částku ${formatCZK(total)} ZAMÍTNUTA (DECLINED).`);
    document.getElementById("pos-declined-box").classList.remove("hidden");
    return;
  }

  // Úspěšná platba (KARTA_POS nebo HOTOVOST)
  const txId = generateUUID("TX");
  const authCode = method === "KARTA_POS" ? `POS-${Math.floor(100000 + Math.random() * 900000)}` : "CASH";
  const tank = db.tankovani.find((t) => t.tankovani_id === posSession.selected_tankovani_id);

  db.transakce.unshift({
    transakce_id: txId,
    tankovani_id: tank ? tank.tankovani_id : null,
    celkova_castka: total,
    metoda: method,
    stav: "ZAPLACENO",
    auth_kod: authCode,
    cas: nowISO(),
    id_obsluhy: 101
  });

  posSession.shop_items.forEach((item) => {
    db.polozky_nakupu.unshift({
      polozka_id: generateUUID("ITM"),
      transakce_id: txId,
      ean: item.ean,
      nazev: item.nazev,
      mnozstvi: item.mnozstvi,
      jednotkova_cena: item.jednotkova_cena,
      dph: item.dph
    });
  });

  const docNum = `POS-${Date.now().toString().slice(-6)}`;
  db.uctenky.unshift({
    uctenka_id: generateUUID("RCT"),
    transakce_id: txId,
    cislo_dokladu: docNum,
    format: "TISK_POS",
    qr_url: null,
    cas_vystaveni: nowISO()
  });

  if (tank) {
    const stojan = db.stojany.find((s) => s.stojan_id === tank.stojan_id);
    if (stojan) stojan.stav = "VOLNY";
  }

  logEvent(`ST-04 [POS]: Transakce ${txId} (${formatCZK(total)}, ${method}) ZAPLACENA. Doklad ${docNum} vytištěn.`);

  posSession.selected_tankovani_id = null;
  posSession.shop_items = [];
  hidePosExceptionUI();

  feedback.innerHTML = `<div class="alert alert-success"><strong>Platba přijata (${formatCZK(total)})!</strong><br>Vytištěn daňový doklad č. <strong>${docNum}</strong>. Stojan je uvolněn.</div>`;
  saveState();
}

document.getElementById("btn-pos-pay-card").addEventListener("click", () => processPosPayment("KARTA_POS"));
document.getElementById("btn-pos-pay-cash").addEventListener("click", () => processPosPayment("HOTOVOST"));

// Výjimky na POS & UC-03 Zápis o nezaplacení
function hidePosExceptionUI() {
  document.getElementById("pos-declined-box").classList.add("hidden");
  document.getElementById("debt-form").classList.add("hidden");
  document.getElementById("debt-form-error").classList.add("hidden");
}

document.getElementById("btn-retry-card").addEventListener("click", () => {
  document.getElementById("pos-card-sim").value = "APPROVED";
  processPosPayment("KARTA_POS");
});

document.getElementById("btn-switch-cash").addEventListener("click", () => {
  processPosPayment("HOTOVOST");
});

document.getElementById("btn-open-debt-form").addEventListener("click", () => {
  const tank = db.tankovani.find((t) => t.tankovani_id === posSession.selected_tankovani_id);
  const total = calculatePosTotal();

  document.getElementById("debt-pump-info").value = tank
    ? `Stojan č. ${tank.stojan_id} (${tank.typ_paliva}, ${tank.objem_l.toFixed(2)} l)`
    : "Pouze zboží ze shopu";
  document.getElementById("debt-amount").value = formatCZK(total);
  document.getElementById("debt-spz").value = tank && tank.spz ? tank.spz : "";
  document.getElementById("debt-name").value = "";
  document.getElementById("debt-id-card").value = "";
  document.getElementById("debt-phone").value = "";
  document.getElementById("debt-pcr").checked = false;

  document.getElementById("debt-form").classList.remove("hidden");
});

document.getElementById("debt-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const spz = document.getElementById("debt-spz").value.trim();
  const name = document.getElementById("debt-name").value.trim();
  const idCard = document.getElementById("debt-id-card").value.trim();
  const phone = document.getElementById("debt-phone").value.trim();
  const isPcr = document.getElementById("debt-pcr").checked;
  const errBox = document.getElementById("debt-form-error");

  // Validace povinných polí (UC-03 alternativní scénář)
  if (!spz || (!isPcr && (!name || !idCard))) {
    errBox.textContent = "Chyba: Vyplňte SPZ, jméno a číslo dokladu (nebo zaškrtněte Předáno PČR).";
    errBox.classList.remove("hidden");
    return;
  }

  errBox.classList.add("hidden");
  const tank = db.tankovani.find((t) => t.tankovani_id === posSession.selected_tankovani_id);
  const total = calculatePosTotal();
  const zapisId = generateUUID("DBT");

  db.zapisy_nezaplaceni.unshift({
    zapis_id: zapisId,
    tankovani_id: tank ? tank.tankovani_id : null,
    dluzna_castka: total,
    spz: spz.toUpperCase(),
    jmeno: name || "Neznámý (Předáno PČR)",
    cislo_op: idCard ? maskDocumentId(idCard) : "N/A",
    telefon: phone || null,
    predano_pcr: isPcr,
    stav: isPcr ? "PCR" : "OTEVRENO",
    id_obsluhy: 101,
    cas: nowISO()
  });

  if (tank) {
    const stojan = db.stojany.find((s) => s.stojan_id === tank.stojan_id);
    if (stojan) stojan.stav = "VOLNY";
  }

  logEvent(`UC-03: Vytvořen Zápis o nezaplacení ${zapisId} (SPZ: ${spz.toUpperCase()}, částka: ${formatCZK(total)}, stav: ${isPcr ? "PCR" : "OTEVRENO"}). Vytištěny 2 kopie.`);

  posSession.selected_tankovani_id = null;
  posSession.shop_items = [];
  hidePosExceptionUI();

  document.getElementById("pos-feedback").innerHTML = `
    <div class="alert alert-warning">
      <strong>Zápis o nezaplacení (${zapisId}) uložen a vytištěn ve 2 kopiích!</strong><br>
      Stojan byl uvolněn pro další zákazníky (incident standardizovaně uzavřen).
    </div>
  `;
  saveState();
});

// ============================================================================
// 3. RENDEROVÁNÍ VŠECH POHLEDŮ
// ============================================================================
function renderAll() {
  renderPumpsOverview();
  renderPosView();
  renderCustomerDisplay();
  renderDatabaseTables();
}

function renderPumpsOverview() {
  const container = document.getElementById("pumps-overview");
  container.innerHTML = db.stojany
    .map(
      (s) => `
      <div class="pump-tile ${s.stav}">
        <div class="pump-header">
          <span>Stojan č. ${s.cislo_stojanu}</span>
          <span>${s.ma_opt ? "OPT + POS" : "Pouze POS"}</span>
        </div>
        <div>Stav: <strong>${s.stav}</strong></div>
      </div>
    `
    )
    .join("");
}

function renderPosView() {
  // Seznam stojanů na POS
  const posPumpsEl = document.getElementById("pos-pumps-list");
  posPumpsEl.innerHTML = db.stojany
    .map((s) => {
      const waitingTank = db.tankovani.find(
        (t) => t.stojan_id === s.stojan_id && s.stav === "CEKA_NA_PLATBU"
      );
      const isSelected = waitingTank && waitingTank.tankovani_id === posSession.selected_tankovani_id;
      return `
        <button type="button"
          class="pos-pump-btn ${waitingTank ? "waiting" : ""} ${isSelected ? "selected" : ""}"
          onclick="${waitingTank ? `selectTankovaniForPos('${waitingTank.tankovani_id}')` : ""}">
          <strong>Stojan č. ${s.cislo_stojanu}</strong> (${s.stav})<br>
          ${
            waitingTank
              ? `<span>${waitingTank.typ_paliva}: ${waitingTank.objem_l.toFixed(2)} l = <strong>${formatCZK(waitingTank.celkova_cena)}</strong></span><br><small>SPZ: ${waitingTank.spz || "Bez SPZ"}</small>`
              : `<span class="muted">Žádné neuhrazené tankování</span>`
          }
        </button>
      `;
    })
    .join("");

  // ANPR náhled vybraného stojanu
  const anprEl = document.getElementById("pos-anpr-preview");
  const selectedTank = db.tankovani.find((t) => t.tankovani_id === posSession.selected_tankovani_id);
  if (selectedTank) {
    anprEl.innerHTML = `
      <div class="anpr-flex">
        <div>
          <strong>Vizuální párování (ST-03): Stojan č. ${selectedTank.stojan_id}</strong><br>
          ${
            selectedTank.spz
              ? `SPZ z kamery: <span class="spz-plate">${selectedTank.spz}</span> <small class="muted">(${selectedTank.foto_url})</small>`
              : `<span class="error-text">Kamera offline / nečitelná SPZ – ověřte vizuálně oknem!</span>`
          }
        </div>
      </div>
    `;
  } else {
    anprEl.innerHTML = `<p class="muted">Vyberte stojan čekající na platbu nebo přidejte zboží ze shopu.</p>`;
  }

  // Položky košíku
  const cartBody = document.getElementById("pos-cart-body");
  const rows = [];
  if (selectedTank) {
    rows.push(`
      <tr>
        <td><strong>Palivo: ${selectedTank.typ_paliva} (Stojan ${selectedTank.stojan_id})</strong></td>
        <td>${selectedTank.objem_l.toFixed(2)} l</td>
        <td>${formatCZK(selectedTank.celkova_cena)}</td>
        <td></td>
      </tr>
    `);
  }
  posSession.shop_items.forEach((item, idx) => {
    rows.push(`
      <tr>
        <td>${item.nazev} <small class="muted">(DPH ${item.dph}%)</small></td>
        <td>${item.mnozstvi} ks</td>
        <td>${formatCZK(item.mnozstvi * item.jednotkova_cena)}</td>
        <td><button type="button" class="btn btn-sm btn-outline" onclick="removeShopItem(${idx})">×</button></td>
      </tr>
    `);
  });

  cartBody.innerHTML = rows.length ? rows.join("") : `<tr><td colspan="4" class="muted">Košík je prázdný</td></tr>`;
  document.getElementById("pos-total-amount").textContent = formatCZK(calculatePosTotal());
}

function removeShopItem(idx) {
  posSession.shop_items.splice(idx, 1);
  renderAll();
}

// Live Sync Zákaznický displej (FR-04 / FR-05)
function renderCustomerDisplay() {
  const selectedTank = db.tankovani.find((t) => t.tankovani_id === posSession.selected_tankovani_id);
  const camFeed = document.getElementById("cd-camera-feed");
  const itemsList = document.getElementById("cd-items-list");
  const totalVal = document.getElementById("cd-total-value");
  const banner = document.getElementById("cd-status-banner");

  if (selectedTank) {
    camFeed.innerHTML = `
      <div style="font-size:2.5rem; margin-bottom:0.5rem;">🚗</div>
      <div style="font-size:1.3rem; font-weight:800;">STOJAN Č. ${selectedTank.stojan_id}</div>
      <div class="mt-05">${
        selectedTank.spz
          ? `Rozpoznaná SPZ: <span class="spz-plate" style="color:#0f172a;">${selectedTank.spz}</span>`
          : "Snímek kamery nedostupný – zkontrolujte číslo stojanu"
      }</div>
      <small class="mt-05" style="color:#94a3b8;">Zkontrolujte prosím správnost stojanu před platbou</small>
    `;
    banner.textContent = `Potvrďte prosím stojan č. ${selectedTank.stojan_id} a celkovou částku`;
  } else {
    camFeed.innerHTML = `Čekání na načtení nákupu obsluhou...`;
    banner.textContent = `Vítejte u čerpací stanice KM-PRONA`;
  }

  const listItems = [];
  if (selectedTank) {
    listItems.push(`<li><span>Palivo ${selectedTank.typ_paliva} (${selectedTank.objem_l.toFixed(2)} l)</span><strong>${formatCZK(selectedTank.celkova_cena)}</strong></li>`);
  }
  posSession.shop_items.forEach((item) => {
    listItems.push(`<li><span>${item.nazev} (${item.mnozstvi}×)</span><strong>${formatCZK(item.mnozstvi * item.jednotkova_cena)}</strong></li>`);
  });

  itemsList.innerHTML = listItems.length ? listItems.join("") : `<li><span>Žádné aktivní položky</span><span>0,00 Kč</span></li>`;
  totalVal.textContent = formatCZK(calculatePosTotal());
}

// Databáze a auditní log
function renderDatabaseTables() {
  document.getElementById("db-transactions").innerHTML = db.transakce.length
    ? db.transakce
        .map(
          (t) => `
        <tr>
          <td><code>${t.transakce_id}</code></td>
          <td>${t.metoda}</td>
          <td>${formatCZK(t.celkova_castka)}</td>
          <td><strong>${t.stav}</strong></td>
          <td>${t.auth_kod}</td>
          <td>${t.cas}</td>
        </tr>`
        )
        .join("")
    : `<tr><td colspan="6" class="muted">Zatím žádné transakce</td></tr>`;

  document.getElementById("db-receipts").innerHTML = db.uctenky.length
    ? db.uctenky
        .map(
          (u) => `
        <tr>
          <td><strong>${u.cislo_dokladu}</strong></td>
          <td>${u.format}</td>
          <td>${u.qr_url ? `<a href="#${u.cislo_dokladu}">${u.qr_url}</a>` : "Papírový tisk"}</td>
          <td>${u.cas_vystaveni}</td>
        </tr>`
        )
        .join("")
    : `<tr><td colspan="4" class="muted">Zatím žádné účtenky</td></tr>`;

  document.getElementById("db-debts").innerHTML = db.zapisy_nezaplaceni.length
    ? db.zapisy_nezaplaceni
        .map(
          (z) => `
        <tr>
          <td><code>${z.zapis_id}</code></td>
          <td><strong>${z.spz}</strong></td>
          <td>${formatCZK(z.dluzna_castka)}</td>
          <td>${z.jmeno}</td>
          <td><code>${z.cislo_op}</code></td>
          <td><strong>${z.stav}</strong></td>
          <td>${z.cas}</td>
        </tr>`
        )
        .join("")
    : `<tr><td colspan="7" class="muted">Zatím žádné incidenty nezaplacení</td></tr>`;

  document.getElementById("audit-log-list").innerHTML = db.audit_log
    .map((entry) => `<li>${entry}</li>`)
    .join("");
}

// Inicializace po načtení stránky
renderAll();
