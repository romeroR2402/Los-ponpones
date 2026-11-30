// Mostrador · pantallas. Cada módulo es una función registrada en VISTAS; el menú sale de GIROS.modulos.
(function () {
  "use strict";
  var $ = M.$, $$ = M.$$, esc = M.esc, money = M.money;
  var app = document.getElementById("app");
  var VISTAS = {};
  var lotes = [];          // lotes con existencia y fecha de caducidad
  var carrito = [];        // venta en curso
  var entrada = null;      // entrada de mercancía en curso
  var filtroProd = { q: "", f: "todos" };

  // =====================================================================
  // Arranque
  // =====================================================================
  function cargando(el) { (el || app).innerHTML = '<div class="spin" aria-label="Cargando"></div>' }
  function arrancar() {
    cargando();
    M.cargarNegocio().then(function (n) {
      if (!M.user) return pantallaAcceso();
      revisarAdmin();
      if (M.negocio && !M.usuarioActivo) return pantallaPausada("usuario");
      if (!n) return onboarding();
      if (!M.plan().conAcceso) return pantallaPausada("plan");
      return entrarApp();
    }).catch(function (e) {
      app.innerHTML = '<div class="auth"><div class="box center"><div class="empty"><div class="ic">' + ic("triangle-alert", 40, 1.5) + '</div><b>No pudimos conectar</b>Revisa tu internet e inténtalo otra vez.</div><button class="btn" onclick="location.reload()">Reintentar</button></div></div>';
      console.error(e);
    });
  }
  // La demo se renueva sola si sus ventas ya no son de hoy (así nunca se ve en ceros frente a un cliente).
  function demoAlDia() {
    if (!M.negocio || !M.negocio.es_demo || !navigator.onLine) return Promise.resolve(false);
    return M.sb.from("mos_ventas").select("creado").eq("negocio_id", M.negocio.id).order("creado", { ascending: false }).limit(1).then(function (r) {
      var ultima = r.data && r.data[0] && new Date(r.data[0].creado);
      if ((ultima && ultima >= M.inicioDia()) || new Date(M.negocio.creado) >= M.inicioDia()) return false;   // ya está al día (o se llenó hoy temprano)
      $("#view").innerHTML = '<div class="empty"><div class="spin" style="margin:24px auto"></div><b>Preparando la tienda de ejemplo…</b>Unos segundos.</div>';
      return M.sb.rpc("mos_demo_reiniciar").then(function (x) {
        if (x.error) return false;
        try { localStorage.removeItem("mostrador-negocio") } catch (e) {}
        return M.cargarNegocio().then(function () { pintarShell(); return true });
      });
    }).catch(function () { return false });
  }
  function entrarApp() {
    pintarShell(); cargando($("#view"));
    return demoAlDia().then(function () { return Promise.all([M.cargarProductos(), cargarLotes()]) }).catch(function (e) { M.error(e) }).then(function () {
      render(); M.sincronizar(); avisarAlertas(); M.lector.reconectarGuardado();
      if (!yaVioRecorrido() && !entrarApp.sinRecorrido) setTimeout(function () { recorrido() }, 600);
    });
  }
  M.sb.auth.onAuthStateChange(function (ev) {
    if (ev === "PASSWORD_RECOVERY") nuevaContrasena();
  });
  window.addEventListener("hashchange", function () { if (M.negocio) render() });
  window.addEventListener("online", estadoRed); window.addEventListener("offline", estadoRed);
  document.addEventListener("mostrador:cola", function () { estadoRed(); var r = ruta(); if (r === "inicio" || r === "ventas") render() });

  function cargarLotes() {
    return M.sb.from("mos_lotes").select("*").eq("negocio_id", M.negocio.id).or("cantidad.gt.0,cambio_proveedor.eq.pendiente")
      .order("caducidad", { ascending: true }).limit(3000).then(function (r) {
        if (r.error) throw r.error; lotes = r.data || []; M.guardar("mostrador-lotes-" + M.negocio.id, lotes);
      }).catch(function () { lotes = M.leer("mostrador-lotes-" + M.negocio.id) || [] });
  }

  // =====================================================================
  // Alertas (se calculan con los datos ya cargados)
  // =====================================================================
  function alertas() {
    var dias = M.diasAviso(), a = { vencidos: [], pronto: [], cambios: [], bajo: [], agotados: [] };
    if (M.tiene("caducidad")) lotes.forEach(function (l) {
      var p = M.porId(l.producto_id); if (!p || !l.caducidad) return;
      var d = M.diasHasta(l.caducidad), it = { l: l, p: p, d: d };
      if (l.cantidad > 0 && l.cambio_proveedor === "pendiente" && M.tiene("reclamoProveedor") && d <= dias) a.cambios.push(it);
      else if (l.cantidad > 0 && d < 0) a.vencidos.push(it);
      else if (l.cantidad > 0 && d <= dias) a.pronto.push(it);
    });
    M.productos.forEach(function (p) {
      if (p.existencia <= 0) a.agotados.push(p);
      else if (p.minimo > 0 && p.existencia <= p.minimo) a.bajo.push(p);
    });
    a.total = a.vencidos.length + a.pronto.length + a.cambios.length + a.bajo.length + a.agotados.length;
    a.urgentes = a.vencidos.length + a.cambios.length;
    return a;
  }
  function avisarAlertas() {
    pintarContadores();
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    var a = alertas(), k = "mostrador-aviso-" + M.negocio.id;
    if (!a.total || localStorage.getItem(k) === M.hoyISO()) return;
    localStorage.setItem(k, M.hoyISO());
    var partes = [];
    if (a.vencidos.length) partes.push(a.vencidos.length + " vencidos");
    if (a.cambios.length) partes.push(a.cambios.length + " por cambiar con proveedor");
    if (a.pronto.length) partes.push(a.pronto.length + " vencen pronto");
    if (a.bajo.length + a.agotados.length) partes.push((a.bajo.length + a.agotados.length) + " se acaban o agotaron");
    navigator.serviceWorker && navigator.serviceWorker.ready.then(function (reg) {
      reg.showNotification(M.negocio.nombre, { body: partes.join(" · "), icon: "icons/icon-192.png", tag: "alertas", data: { url: "index.html#/alertas" } });
    }).catch(function () {});
  }

  // =====================================================================
  // Acceso (entrar / crear cuenta)
  // =====================================================================
  function pantallaAcceso(modo) {
    modo = modo || "entrar";
    app.innerHTML = '<div class="auth"><div class="box">' +
      '<div class="brand"><span class="logo">' + ic("store", 20, 2) + '</span><span>Mostrador</span></div>' +
      '<h1 class="hero-t">Tu negocio, en orden y sin complicaciones.</h1>' +
      '<p class="body">Vende, escanea tu mercancía y entérate de lo que se acaba o se va a vencer.</p><div class="inst-slot mt"></div>' +
      '<div class="card mt"><div class="tabs" role="tablist"><button type="button" data-m="entrar" class="' + (modo === "entrar" ? "on" : "") + '">Entrar</button><button type="button" data-m="crear" class="' + (modo === "crear" ? "on" : "") + '">Crear cuenta</button></div>' +
      '<form id="fa" novalidate>' +
      (modo === "crear" ? '<label class="f"><span>Tu nombre</span><input class="inp" name="nombre" autocomplete="name" required></label>' : "") +
      '<label class="f"><span>Correo</span><input class="inp" name="email" type="email" autocomplete="email" inputmode="email" required></label>' +
      '<label class="f"><span>Contraseña</span><input class="inp" name="pass" type="password" autocomplete="' + (modo === "crear" ? "new-password" : "current-password") + '" minlength="6" required>' +
      (modo === "crear" ? "<small>Mínimo 6 caracteres.</small>" : "") + '</label>' +
      '<div id="fa-msg"></div><button class="btn block lg">' + (modo === "crear" ? "Crear mi cuenta" : "Entrar") + "</button>" +
      (modo === "entrar" ? '<p class="center mt small"><a href="#" id="olvide">Olvidé mi contraseña</a></p>' : "") +
      "</form></div>" +
      '<div class="card mt" style="text-align:center"><p class="body small" style="margin:0 0 10px">¿Quieres verla funcionando antes de registrarte?</p>' +
      '<button class="btn alt block lg" id="ver-demo">' + ic("store", 20) + ' Ver la demo: tienda de ejemplo</button></div></div></div>';
    M.pintarInstalar();
    $$(".tabs button").forEach(function (b) { b.onclick = function () { pantallaAcceso(b.dataset.m) } });
    var f = $("#fa"), msg = $("#fa-msg");
    $("#ver-demo").onclick = function () {
      var b = this; b.disabled = true; b.textContent = "Abriendo la demo…";
      M.sb.auth.signInWithPassword({ email: M.DEMO.email, password: M.DEMO.pass }).then(function (r) {
        if (r.error) { b.disabled = false; b.textContent = "Ver la demo"; return M.error(r.error) }
        location.hash = "#/inicio"; arrancar();
      });
    };
    if ($("#olvide")) $("#olvide").onclick = function (e) {
      e.preventDefault(); var em = f.email.value.trim();
      if (!/\S+@\S+\.\S+/.test(em)) { mensaje(msg, "warn", "Escribe tu correo arriba y vuelve a tocar “Olvidé mi contraseña”."); return }
      M.sb.auth.resetPasswordForEmail(em, { redirectTo: location.href.split("#")[0] }).then(function (r) {
        if (r.error) return M.error(r.error); mensaje(msg, "info", "Te mandamos un correo para crear una contraseña nueva.");
      });
    };
    f.onsubmit = function (e) {
      e.preventDefault();
      var em = f.email.value.trim().toLowerCase(), pw = f.pass.value;
      if (modo === "crear" && !f.nombre.value.trim()) return mensaje(msg, "warn", "Escribe tu nombre.");
      if (!/\S+@\S+\.\S+/.test(em)) return mensaje(msg, "warn", "Revisa tu correo.");
      if (pw.length < 6) return mensaje(msg, "warn", "La contraseña debe tener al menos 6 caracteres.");
      var btn = $("button.btn", f); btn.disabled = true;
      // Crear cuenta: la función mos-registro la crea; si la verificación está activa manda un código al correo.
      var p = modo === "crear"
        ? registro({ accion: "registrar", email: em, password: pw, nombre: f.nombre.value.trim() }).then(function (j) {
            if (j.verificar && j.ok) return { verificar: true };
            if (!j.ok) return { error: { message: j.error || "No se pudo crear la cuenta" }, verificar: j.verificar };
            return M.sb.auth.signInWithPassword({ email: em, password: pw });
          })
        : M.sb.auth.signInWithPassword({ email: em, password: pw });
      p.then(function (r) {
        btn.disabled = false;
        if (r.verificar && !r.error) return pantallaCodigo(em, pw);
        if (r.error && /Email not confirmed/i.test(r.error.message || "")) {   // entró sin haber verificado: mandamos código nuevo
          registro({ accion: "reenviar", email: em });
          return pantallaCodigo(em, pw);
        }
        if (r.error) return M.error(r.error);
        if (!r.data || !r.data.session) return mensaje(msg, "warn", "No pudimos entrar. Intenta de nuevo.");
        arrancar();
      }).catch(function (er) { btn.disabled = false; M.error(er) });
    };
  }
  function registro(cuerpo) {
    var C = window.MOSTRADOR || {};
    return fetch(C.url + "/functions/v1/mos-registro", { method: "POST", headers: { "Content-Type": "application/json", apikey: C.key }, body: JSON.stringify(cuerpo) })
      .then(function (res) { return res.json() });
  }
  // Paso 2 del registro: escribir el código de 6 dígitos que llegó al correo.
  function pantallaCodigo(em, pw) {
    app.innerHTML = '<div class="auth"><div class="box"><div class="brand"><span class="logo">' + ic("store", 20, 2) + '</span><span>Mostrador</span></div>' +
      '<h1 class="hero-t">Revisa tu correo</h1><p class="body">Te mandamos un código de 6 números a <b>' + esc(em) + '</b>. Escríbelo aquí para activar tu cuenta. ' +
      '<span class="muted">Si no lo ves, busca en “Spam” o “Promociones”.</span></p>' +
      '<form class="card mt" id="fc" novalidate><label class="f"><span>Código</span><input class="inp big" name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" style="text-align:center;letter-spacing:.3em" autofocus></label>' +
      '<div id="fc-msg"></div><button class="btn block lg">Activar mi cuenta</button>' +
      '<div class="row between mt small"><a href="#" id="fc-re">Mandar otro código</a><a href="#" id="fc-otro">Usar otro correo</a></div></form></div></div>';
    var f = $("#fc"), msg = $("#fc-msg");
    f.codigo.oninput = function () { var v = this.value.replace(/\D/g, ""); if (v !== this.value) this.value = v; if (v.length === 6) f.requestSubmit ? f.requestSubmit() : f.onsubmit(new Event("submit")) };
    $("#fc-otro").onclick = function (e) { e.preventDefault(); pantallaAcceso("crear") };
    $("#fc-re").onclick = function (e) {
      e.preventDefault(); var a = this; a.style.pointerEvents = "none";
      registro({ accion: "reenviar", email: em }).then(function (j) {
        a.style.pointerEvents = "";
        if (j.ya) return mensaje(msg, "info", "Tu cuenta ya estaba activada. Entra con tu correo y contraseña.");
        mensaje(msg, j.ok ? "info" : "warn", j.ok ? "Listo, te mandamos un código nuevo." : (j.error || "No se pudo mandar"));
      });
    };
    f.onsubmit = function (e) {
      e.preventDefault();
      var c = f.codigo.value.replace(/\D/g, ""); if (c.length !== 6) return mensaje(msg, "warn", "El código tiene 6 números.");
      var b = $("button.btn", f); if (b.disabled) return; b.disabled = true; b.textContent = "Activando…";
      registro({ accion: "verificar", email: em, codigo: c }).then(function (j) {
        if (!j.ok) { b.disabled = false; b.textContent = "Activar mi cuenta"; f.codigo.select(); return mensaje(msg, "warn", j.error || "Código incorrecto") }
        if (!pw) { M.toast("¡Cuenta activada! Ya puedes entrar ✓", "ok"); return pantallaAcceso("entrar") }
        return M.sb.auth.signInWithPassword({ email: em, password: pw }).then(function (r) {
          if (r.error) { b.disabled = false; b.textContent = "Activar mi cuenta"; return M.error(r.error) }
          M.toast("¡Cuenta activada! ✓", "ok"); arrancar();
        });
      }).catch(function (er) { b.disabled = false; b.textContent = "Activar mi cuenta"; M.error(er) });
    };
  }
  function mensaje(el, tipo, t) { el.innerHTML = '<div class="note ' + tipo + '">' + esc(t) + "</div>" }
  function nuevaContrasena() {
    var h = M.hoja('<h2>Crea tu contraseña nueva</h2><form id="fp"><label class="f"><span>Contraseña nueva</span><input class="inp" type="password" minlength="6" autofocus required></label><button class="btn block">Guardar</button></form>');
    $("#fp", h).onsubmit = function (e) {
      e.preventDefault(); var v = $("input", h).value; if (v.length < 6) return M.toast("Mínimo 6 caracteres", "bad");
      M.sb.auth.updateUser({ password: v }).then(function (r) { if (r.error) return M.error(r.error); M.cerrarHoja(); M.toast("Contraseña actualizada ✓", "ok"); arrancar() });
    };
  }

  // =====================================================================
  // Registro del negocio (onboarding en 3 pasos)
  // =====================================================================
  var onb = null;
  function onboarding(paso) {
    if (!onb) onb = { giro: null, nombre: "", persona: (M.user.user_metadata && M.user.user_metadata.nombre) || "", estado: "Ciudad de México", municipio: "", telefono: "", caps: {} };
    paso = paso || 1;
    var html = '<div class="onb"><div class="row between"><div class="brand"><span class="logo">' + ic("store", 20, 2) + '</span><span>Mostrador</span></div><button class="btn ghost sm" id="salir">Salir</button></div>' +
      '<div class="steps" aria-label="Paso ' + paso + ' de 3"><i class="on"></i><i class="' + (paso > 1 ? "on" : "") + '"></i><i class="' + (paso > 2 ? "on" : "") + '"></i></div>';
    if (paso === 1) {
      html += '<h1>¿Qué tipo de negocio tienes?</h1><p class="body">Así preparamos el sistema con lo que tú usas. Lo puedes ajustar después.</p><div class="giros mt">' +
        GIROS.lista.map(function (g) {
          return '<button class="giro' + (onb.giro === g.id ? " on" : "") + '" data-g="' + g.id + '"><span class="ic">' + ic(g.ic, 26) + "</span><b>" + esc(g.nombre) + "</b><small>" + esc(g.ejemplo) + "</small></button>";
        }).join("") + "</div>";
    } else if (paso === 2) {
      var g = GIROS.get(onb.giro);
      html += '<h1>Cuéntanos de tu ' + esc(g.nombre.toLowerCase()) + '</h1><p class="body">Sólo lo básico.</p><form id="f2" class="card mt" novalidate>' +
        '<label class="f"><span>Nombre del negocio</span><input class="inp" name="nombre" value="' + esc(onb.nombre) + '" placeholder="Ej. Abarrotes Doña Lupe" required autofocus></label>' +
        '<label class="f"><span>Tu nombre</span><input class="inp" name="persona" value="' + esc(onb.persona) + '" autocomplete="name"></label>' +
        '<div class="grid2"><label class="f"><span>Estado</span><select class="inp" name="estado">' + GIROS.estados.map(function (e) { return "<option" + (e === onb.estado ? " selected" : "") + ">" + e + "</option>" }).join("") + "</select></label>" +
        '<label class="f"><span>Alcaldía o municipio</span><input class="inp" name="municipio" value="' + esc(onb.municipio) + '" placeholder="Ej. Iztapalapa"></label></div>' +
        '<label class="f"><span>WhatsApp del negocio <span class="muted">(opcional)</span></span><input class="inp" name="telefono" inputmode="tel" value="' + esc(onb.telefono) + '" placeholder="10 dígitos"></label>' +
        '<div id="f2m"></div><div class="acts"><button type="button" class="btn ghost" id="atras">Atrás</button><button class="btn">Continuar</button></div></form>';
    } else {
      html += '<h1>¿Cómo trabajas?</h1><p class="body">Activamos sólo lo que te sirve. Lo demás no te estorba.</p><div class="qcard mt" id="caps">' + preguntasCaps() + "</div>" +
        '<div class="acts"><button class="btn ghost" id="atras">Atrás</button><button class="btn" id="crear">Crear mi negocio</button></div>';
    }
    app.innerHTML = html + "</div>";
    $("#salir").onclick = salir;
    if (paso === 1) $$(".giro").forEach(function (b) {
      b.onclick = function () {
        if (onb.giro !== b.dataset.g) onb.caps = JSON.parse(JSON.stringify(GIROS.get(b.dataset.g).capacidades));
        onb.giro = b.dataset.g; onboarding(2);
      };
    });
    if (paso === 2) {
      $("#atras").onclick = function () { leer2(); onboarding(1) };
      $("#f2").onsubmit = function (e) { e.preventDefault(); leer2(); if (!onb.nombre) return mensaje($("#f2m"), "warn", "Escribe el nombre de tu negocio."); onboarding(3) };
    }
    if (paso === 3) {
      $("#atras").onclick = function () { onboarding(2) };
      $("#caps").onchange = function (e) { onb.caps[e.target.name] = e.target.checked; $("#caps").innerHTML = preguntasCaps() };
      $("#crear").onclick = crearNegocio;
    }
    function leer2() { var f = $("#f2"); ["nombre", "persona", "estado", "municipio", "telefono"].forEach(function (k) { onb[k] = f[k].value.trim() }) }
  }
  function preguntasCaps() {
    return Object.keys(GIROS.capacidades).filter(function (k) { var c = GIROS.capacidades[k]; return !c.requiere || onb.caps[c.requiere] }).map(function (k) {
      var c = GIROS.capacidades[k];
      return '<label class="check"><input type="checkbox" name="' + k + '"' + (onb.caps[k] ? " checked" : "") + '><span><b>' + esc(c.pregunta) + '</b><br><span class="muted small">' + esc(c.ayuda) + "</span></span></label>";
    }).join("");
  }
  function crearNegocio() {
    var b = $("#crear"); b.disabled = true; b.textContent = "Creando…";
    var caps = {}; Object.keys(onb.caps).forEach(function (k) { if (onb.caps[k]) caps[k] = true });
    if (!caps.caducidad) delete caps.reclamoProveedor;
    M.sb.rpc("mos_crear_negocio", { p: { nombre: onb.nombre, giro: onb.giro, capacidades: caps, modulos: GIROS.modulos.map(function (m) { return m.id }),
      persona: onb.persona, estado: onb.estado, municipio: onb.municipio, telefono: onb.telefono } }).then(function (r) {
      if (r.error) throw r.error;
      localStorage.setItem("mostrador-negocio", r.data); onb = null;
      return M.cargarNegocio();
    }).then(function () {
      location.hash = "#/inicio";
      entrarApp.sinRecorrido = true;
      return entrarApp();
    }).then(function () {
      entrarApp.sinRecorrido = false;
      if (!sinRecorrido()) setTimeout(function () { recorrido({ nuevo: true }) }, 500);
    }).catch(function (e) { b.disabled = false; b.textContent = "Crear mi negocio"; M.error(e) });
  }

  // =====================================================================
  // Estructura (barra superior, menú lateral, barra inferior)
  // =====================================================================
  function ruta() { return (location.hash.replace(/^#\/?/, "").split("?")[0] || "inicio").split("/")[0] }
  function persona() { return ((M.user && M.user.user_metadata && M.user.user_metadata.nombre) || (M.user && M.user.email) || "").trim() }
  function iniciales(n) { var p = n.split(/[\s@.]+/).filter(Boolean); return ((p[0] || "?").charAt(0) + (p[1] ? p[1].charAt(0) : "")).toUpperCase() }
  function pintarShell() {
    var mods = M.modulosActivos(), movil = mods.filter(function (m) { return m.movil }), nom = persona();
    var marca = '<a class="brand" href="#/inicio"><span class="logo">' + ic(M.giro.ic || "store", 20, 2) + '</span><span class="ellipsis">' + esc(M.negocio.nombre) + "</span></a>";
    app.innerHTML = '<div class="shell"><nav class="side" aria-label="Menú">' + marca + mods.map(function (m) {
        return '<a href="#/' + m.id + '" data-r="' + m.id + '">' + ic(m.ic, 20) + esc(m.t) + (m.id === "alertas" ? '<span class="n hide" data-n></span>' : "") + "</a>";
      }).join("") + (M.esSuperAdmin ? '<a href="admin.html" class="side-admin">' + ic("shield-check", 20) + "Administración</a>" : "") + '<div class="grow"></div><a href="#" id="side-tour">' + ic("sparkles", 20) + 'Cómo funciona</a><a href="#" class="install" onclick="M.pedirInstalar();return false">' + ic("download", 20) + 'Instalar app</a><a href="#" id="side-salir">' + ic("log-out", 20) + "Cerrar sesión</a></nav>" +
      '<div style="min-width:0"><header class="top"><div class="in">' + marca.replace('class="brand"', 'class="brand grow"') +
      '<div class="tsearch search"><span class="lupa">' + ic("search", 18) + '</span><input class="inp" id="top-q" placeholder="Buscar un producto…" autocomplete="off" aria-label="Buscar un producto"></div><div class="grow only-desk"></div>' +
      '<span id="net"></span><a class="ibtn" id="lec" href="#/lector" title="Lector de códigos" aria-label="Lector de códigos" style="text-decoration:none;position:relative">' + ic("scan-barcode", 21) + '<i id="lec-dot" class="hide" style="position:absolute;top:8px;right:8px;width:9px;height:9px;border-radius:50%;background:var(--primary);box-shadow:0 0 0 2px var(--surface)"></i></a>' +
      '<a class="ibtn" href="#/alertas" title="Alertas" aria-label="Alertas" style="position:relative;text-decoration:none">' + ic("bell", 21) + '<span class="n hide" data-n></span></a>' +
      '<span class="row" style="gap:10px;margin-left:4px"><span class="hola">Hola,<b>' + esc(nom.split(/[\s@]/)[0]) + '</b></span><span class="avatar" title="' + esc(nom) + '">' + esc(iniciales(nom)) + "</span></span></div></header>" +
      (M.negocio.es_demo ? '<div class="demo-bar">' + ic("sparkles", 18) + '<span class="grow"><b>Tienda de ejemplo.</b> Vende, escanea y mueve lo que quieras: es una demostración.</span>' +
        '<button class="btn sm ghost" id="demo-reset">Reiniciar demo</button><button class="btn sm" id="demo-salir">Crear mi tienda</button></div>' : "") +
      avisoPlan() +
      '<main id="view" tabindex="-1"></main></div></div>' +
      '<nav class="tabbar" aria-label="Menú">' + movil.map(function (m) {
        return '<a href="#/' + m.id + '" data-r="' + m.id + '">' + ic(m.ic, 22) + esc(m.corto || m.t) + (m.id === "alertas" ? '<span class="n hide" data-n></span>' : "") + "</a>";
      }).join("") + '<a href="#" id="mas">' + ic("menu", 22) + "Más</a></nav>";
    $("#side-salir").onclick = function (e) { e.preventDefault(); salir() };
    $("#side-tour").onclick = function (e) { e.preventDefault(); recorrido() };
    $("#mas").onclick = function (e) { e.preventDefault(); menuMas() };
    if ($("#demo-reset")) $("#demo-reset").onclick = function () {
      M.confirmar("¿Reiniciar la demo?", "Se borra lo que movieron y la tienda vuelve a quedar como nueva, con un mes de ventas.", "Reiniciar").then(function (ok) {
        if (!ok) return;
        cargando($("#view"));
        M.sb.rpc("mos_demo_reiniciar").then(function (r) {
          if (r.error) return M.error(r.error);
          carrito = []; entrada = null; localStorage.removeItem("mostrador-negocio");
          M.cargarNegocio().then(entrarApp).then(function () { M.toast("Demo reiniciada ✓", "ok") });
        });
      });
    };
    if ($("#demo-salir")) $("#demo-salir").onclick = function () {
      M.confirmar("Crear tu propia tienda", "Saldrás de la demo para entrar o crear tu cuenta.", "Continuar").then(function (ok) { if (ok) salir() });
    };
    $("#top-q").onkeydown = function (e) {
      if (e.key !== "Enter") return; var v = this.value.trim(); if (!v) return;
      var p = M.porCodigo(v); this.value = "";
      if (p) return detalleProducto(p);
      filtroProd.q = v; filtroProd.f = "todos"; if (ruta() === "productos") render(); else location.hash = "#/productos";
    };
    estadoRed();
  }
  function menuMas() {
    var extra = M.modulosActivos().filter(function (m) { return !m.movil });
    var h = M.hoja('<h2>' + esc(M.negocio.nombre) + '</h2><div class="list">' + extra.map(function (m) {
      return '<a class="li" href="#/' + m.id + '" data-cerrar><span class="thumb">' + ic(m.ic, 20) + '</span><span class="t"><b>' + esc(m.t) + "</b></span>" + ic("chevron-right", 18) + "</a>";
    }).join("") + (M.esSuperAdmin ? '<a class="li" href="admin.html"><span class="thumb">' + ic("shield-check", 20) + '</span><span class="t"><b>Administración</b><small>Tus tiendas, pagos y accesos</small></span>' + ic("chevron-right", 18) + "</a>" : "") +
      '<button class="li" id="mm-tour"><span class="thumb">' + ic("sparkles", 20) + '</span><span class="t"><b>Cómo funciona la app</b><small>Recorrido de cada sección</small></span></button>' +
      '<button class="li install" id="mm-inst"><span class="thumb">' + ic("download", 20) + '</span><span class="t"><b>Instalar como app</b></span></button>' +
      '<button class="li" id="mm-salir"><span class="thumb">' + ic("log-out", 20) + '</span><span class="t"><b>Cerrar sesión</b><small>' + esc(M.user.email) + "</small></span></button></div>");
    $$("a.li", h).forEach(function (a) { a.addEventListener("click", function () { setTimeout(M.cerrarHoja, 0) }) });
    $("#mm-inst", h).onclick = function () { M.cerrarHoja(); M.pedirInstalar() };
    $("#mm-tour", h).onclick = function () { M.cerrarHoja(); recorrido() };
    $("#mm-salir", h).onclick = function () { M.cerrarHoja(); salir() };
  }
  function estadoRed() {
    var el = $("#net"); if (!el) return;
    var n = M.cola().length;
    el.innerHTML = !navigator.onLine ? '<span class="net off">Sin internet' + (n ? " · " + n + " por subir" : "") + "</span>"
      : n ? '<span class="net sync">Subiendo ' + n + "…</span>" : "";
  }
  function pintarContadores() {
    var a = alertas(), n = a.vencidos.length + a.pronto.length + a.cambios.length + a.bajo.length;
    $$("[data-n]").forEach(function (el) { el.textContent = n > 99 ? "99+" : n; el.classList.toggle("hide", !n) });
  }
  function render() {
    if (!M.negocio || !$("#view")) return;
    var r = ruta(), mod = null;
    M.modulosActivos().forEach(function (m) { if (m.id === r) mod = m });
    if (!mod || !VISTAS[r]) { location.hash = "#/inicio"; return }
    $$("[data-r]").forEach(function (a) { a.classList.toggle("on", a.dataset.r === r) });
    var v = $("#view"); v.innerHTML = ""; window.scrollTo(0, 0); document.body.setAttribute("data-r", r);
    var sb0 = $("#selbar"); if (sb0) sb0.parentNode.removeChild(sb0);
    if (r !== "productos") selProd = null;
    document.title = mod.t + " · " + M.negocio.nombre;
    VISTAS[r](v);
    pintarContadores();
  }
  function salir() {
    var n = M.cola().length;
    (n ? M.confirmar("Tienes " + n + " ventas sin subir", "Si sales ahora sin internet, esas ventas se quedan guardadas en este celular hasta que vuelvas a entrar.", "Salir de todos modos", true) : Promise.resolve(true)).then(function (ok) {
      if (!ok) return;
      M.sb.auth.signOut().finally(function () {
        // No dejamos datos del negocio en este dispositivo (salvo ventas pendientes de subir)
        Object.keys(localStorage).forEach(function (k) { if (/^mostrador-(productos|lotes|negocio)/.test(k)) localStorage.removeItem(k) });
        M.negocio = null; M.user = null; M.productos = []; lotes = []; carrito = []; entrada = null;
        location.hash = ""; pantallaAcceso();
      });
    });
  }

  // =====================================================================
  // Componentes compartidos
  // =====================================================================
  var ICONO_CATEGORIA = { "Todos": "layout-grid", "Bebidas": "cup-soda", "Lácteos": "milk", "Salchichonería": "ham", "Carnes frías": "ham", "Botanas": "popcorn",
    "Dulces": "candy", "Galletas": "cookie", "Pan": "croissant", "Abarrotes": "shopping-basket", "Despensa": "shopping-basket", "Cereales": "wheat", "Granel": "package-open",
    "Congelados": "snowflake", "Vinos y licores": "wine", "Bebés": "baby", "Frutas y verduras": "apple", "Higiene": "bath", "Cuidado personal": "sparkles", "Limpieza": "spray-can",
    "Mascotas": "bone", "Cigarros": "box", "Herramientas": "hammer", "Tornillería": "wrench", "Eléctrico": "zap", "Plomería": "droplet", "Pinturas": "paint-bucket",
    "Pegamentos": "droplet", "Jardinería": "apple", "Cerrajería": "wrench", "Construcción": "hammer", "Analgésicos": "pill", "Antigripales": "pill", "Antibióticos": "pill",
    "Gastrointestinal": "pill", "Vitaminas": "heart-pulse", "Curación": "bandage", "Dermatológicos": "sparkles", "Cuadernos": "notebook", "Escritura": "pencil",
    "Arte y manualidades": "scissors", "Oficina": "sticky-note", "Papel": "book-open", "Mochilas": "backpack", "Copias e impresiones": "receipt", "Regalos": "gift", "Temporada escolar": "backpack" };
  function icCat(c, s) { return ic(ICONO_CATEGORIA[c] || "tag", s || 20) }
  M.icCat = icCat;
  function imgOIcono(p, s) {
    // El ícono de la categoría se ve mientras carga la foto (o si nunca carga por mala señal).
    return icCat(p.categoria, s) + (p.imagen ? '<img class="foto" src="' + esc(p.imagen) + '" alt="" loading="lazy" onload="this.classList.add(\'ok\')" onerror="this.remove()">' : "");
  }
  function thumb(p) { return '<span class="thumb" aria-hidden="true">' + imgOIcono(p, 22) + "</span>" }
  function estadoStock(p) {
    if (p.existencia <= 0) return '<span class="badge bad">Agotado</span>';
    if (p.minimo > 0 && p.existencia <= p.minimo) return '<span class="badge warn">Se acaba · ' + M.cant(p.existencia, p.unidad) + "</span>";
    return '<span class="badge ok">' + M.cant(p.existencia, p.unidad) + "</span>";
  }
  function lotesDe(p) { return lotes.filter(function (l) { return l.producto_id === p.id && l.cantidad > 0 }) }
  function proximaCaducidad(p) { var l = lotesDe(p).filter(function (x) { return x.caducidad })[0]; return l ? M.diasHasta(l.caducidad) : null }
  function badgeCad(d) { if (d == null) return ""; return '<span class="badge ' + (d < 0 ? "bad" : d <= M.diasAviso() ? "warn" : "") + '">' + M.vence(d) + "</span>" }
  function buscar(lista, q) {
    q = (q || "").trim().toLowerCase(); if (!q) return lista;
    var ws = q.normalize("NFD").replace(/[̀-ͯ]/g, "").split(/\s+/);
    return lista.filter(function (p) {
      var s = (p.nombre + " " + (p.codigo || "") + " " + (p.categoria || "") + " " + JSON.stringify(p.atributos || {})).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
      return ws.every(function (w) { return s.indexOf(w) >= 0 });
    });
  }
  function categorias() {
    var s = {}; (M.giro.categorias || []).forEach(function (c) { s[c] = 1 }); M.productos.forEach(function (p) { if (p.categoria) s[p.categoria] = 1 });
    return Object.keys(s);
  }
  function esDueno() { return M.rol === "dueno" }
  function puedeInventario() { return M.rol === "dueno" || M.rol === "encargado" }

  // =====================================================================
  // INICIO
  // =====================================================================
  VISTAS.inicio = function (v) {
    var a = alertas(), persona = (M.user.user_metadata && M.user.user_metadata.nombre || "").split(" ")[0];
    var cad = M.tiene("caducidad");
    v.innerHTML = '<div class="pagehead"><div><p class="muted small" style="margin:0">' + esc(M.fecha(M.hoyISO())) + '</p><h1>Hola' + (persona ? ", " + esc(persona) : "") + '</h1></div>' +
      '<div class="row"><a class="btn lg" href="#/vender">' + ic("receipt", 20) + ' Vender</a></div></div><div class="inst-slot"></div>' +
      '<div class="kpis"><div class="kpi dark"><span class="muted small">Vendiste hoy</span><b id="k-hoy">…</b><span class="muted xs" id="k-n"></span></div>' +
      '<a class="kpi" href="#/ventas"><span class="muted small">Ganancia de hoy</span><b id="k-gan">…</b><span class="muted xs">estimada</span></a>' +
      '<a class="kpi ' + (a.bajo.length + a.agotados.length ? "warn" : "") + '" href="#/alertas"><span class="muted small">Se acaban o agotaron</span><b>' + (a.bajo.length + a.agotados.length) + '</b><span class="muted xs">productos</span></a>' +
      (cad ? '<a class="kpi ' + (a.vencidos.length || a.cambios.length ? "bad" : a.pronto.length ? "warn" : "") + '" href="#/alertas"><span class="muted small">Caducidades</span><b>' + (a.vencidos.length + a.pronto.length + a.cambios.length) + '</b><span class="muted xs">' + (a.vencidos.length ? a.vencidos.length + " ya vencidos" : "vencen en " + M.diasAviso() + " días o menos") + "</span></a>"
        : '<a class="kpi" href="#/productos"><span class="muted small">Productos</span><b>' + M.productos.length + '</b><span class="muted xs">en tu catálogo</span></a>') + "</div>" +
      (M.cola().length ? '<div class="note warn mt">' + ic("triangle-alert", 18) + ' Tienes ' + M.cola().length + " ventas guardadas en este celular. Se suben solas cuando vuelva el internet.</div>" : "") +
      (!M.productos.length ? '<div class="card mt"><h2>Empieza por tus productos</h2><p class="body">Escanea el código de barras y nosotros buscamos el nombre. Si no aparece, lo escribes una sola vez.</p><div class="acts"><button class="btn" id="i-esc">' + ic("scan-barcode", 18) + ' Escanear productos</button><a class="btn ghost" href="#/productos">Agregar a mano</a></div></div>' : "") +
      (M.modulosActivos().some(function (m) { return m.id === "caja" }) ? '<div id="i-caja"></div>' : "") +
      '<div class="sec"><h2>Atención</h2><a href="#/alertas" class="small">Ver todo →</a></div><div id="i-al"></div>' +
      '<div class="sec"><h2>Últimas ventas</h2><a href="#/ventas" class="small">Ver todas →</a></div><div id="i-ven"><div class="spin"></div></div>' +
      (puedeInventario() ? '<div class="sec"><h2>Accesos rápidos</h2></div><div class="row wrap"><a class="btn alt" href="#/entradas">' + ic("truck", 18) + ' Dar entrada a mercancía</a><button class="btn alt" id="i-nuevo">＋ Nuevo producto</button></div>' : "");
    M.pintarInstalar();
    if ($("#i-caja", v)) cajaAbierta().then(function (k) {
      var el = $("#i-caja", v); if (!el) return;
      if (!k) { el.innerHTML = '<a class="note warn mt cj-ini" href="#/caja">' + ic("wallet", 18) + ' <span class="grow"><b>La caja está cerrada.</b> Ábrela con el dinero con que empiezas el día.</span>' + ic("chevron-right", 18) + "</a>"; return }
      cajaResumen(k.id).then(function (r) {
        if ($("#i-caja", v)) el.innerHTML = '<a class="note info mt cj-ini" href="#/caja">' + ic("wallet", 18) + ' <span class="grow"><b>Caja abierta.</b> Debe haber ' + money(r.esperado) + (Number(r.gastos) ? " · gastos " + money(r.gastos) : "") + "</span>" + ic("chevron-right", 18) + "</a>";
      });
    }).catch(function () {});
    if ($("#i-esc", v)) $("#i-esc", v).onclick = escanearAlta;
    if ($("#i-nuevo", v)) $("#i-nuevo", v).onclick = function () { formProducto() };
    pintarListaAlertas($("#i-al", v), a, 5);
    M.sb.from("mos_ventas").select("id,folio,total,pago,items,creado,cancelada").eq("negocio_id", M.negocio.id).gte("creado", M.inicioDia().toISOString())
      .order("creado", { ascending: false }).limit(1000).then(function (r) {
        if (!$("#k-hoy", v)) return; // ya se cambió de pantalla
        var vs = (r.data || []).filter(function (x) { return !x.cancelada }), pend = M.cola();
        var tot = 0, gan = 0;
        vs.concat(pend).forEach(function (x) { (x.items || []).forEach(function (it) { tot += it.cantidad * it.precio; gan += it.cantidad * (it.precio - (it.costo || 0)) }) });
        $("#k-hoy", v).textContent = money(tot); $("#k-n", v).textContent = (vs.length + pend.length) + " ventas";
        $("#k-gan", v).textContent = esDueno() ? money(gan) : "—";
        var lista = pend.map(function (x) { x._pend = true; return x }).concat(r.data || []).slice(0, 6);
        $("#i-ven", v).innerHTML = lista.length ? '<div class="list">' + lista.map(filaVenta).join("") + "</div>" : '<div class="card empty"><b>Aún no hay ventas hoy</b>Cuando cobres, aparecerán aquí.</div>';
        $$("#i-ven [data-v]", v).forEach(function (b) { b.onclick = function () { verVenta(lista.filter(function (x) { return x.id === b.dataset.v })[0]) } });
      }).catch(function () { var el = $("#i-ven", v); if (el) el.innerHTML = '<div class="card empty">Sin conexión</div>' });
  };
  function filaVenta(x) {
    var n = (x.items || []).reduce(function (s, it) { return s + 1 }, 0);
    return '<button class="li" data-v="' + x.id + '"><span class="thumb">' + ic({ efectivo: "wallet", tarjeta: "credit-card", transferencia: "landmark", fiado: "book-open" }[x.pago] || "receipt", 20) + '</span><span class="t"><b>' +
      (x._pend ? "Por subir" : "Venta #" + x.folio) + "</b><small>" + M.fechaHora(x.creado) + " · " + n + (n === 1 ? " producto" : " productos") + (x.cliente ? " · " + esc(x.cliente) : "") + "</small></span>" +
      (x.cancelada ? '<span class="badge bad">Cancelada</span>' : x._pend ? '<span class="badge warn">Sin subir</span>' : "") + "<b>" + money(x.total != null ? x.total : totalItems(x.items)) + "</b></button>";
  }
  function totalItems(items) { return M.r2((items || []).reduce(function (s, it) { return s + M.r2(it.cantidad * it.precio) }, 0)) }

  // =====================================================================
  // VENDER (punto de venta)
  // =====================================================================
  var catVenta = "";
  VISTAS.vender = function (v) {
    var cats = categorias().filter(function (c) { return M.productos.some(function (p) { return p.categoria === c }) });
    v.innerHTML = '<div class="pos"><div><div class="search"><span class="lupa">' + ic("search", 18) + '</span><input class="inp" id="v-q" placeholder="Busca o escanea un producto" autocomplete="off" autofocus aria-label="Buscar producto"><button class="ibtn" id="v-esc" title="Escanear con la cámara" aria-label="Escanear con la cámara">' + ic("camera", 20) + "</button></div>" +
      (cats.length ? '<div class="sec" style="margin-top:20px"><h2>Categorías</h2></div><div class="tiles" id="v-cats">' + [""].concat(cats).map(function (c) {
        return '<button class="tile' + (catVenta === c ? " on" : "") + '" data-c="' + esc(c) + '">' + icCat(c || "Todos", 28) + "<span>" + esc(c || "Todos") + "</span></button>";
      }).join("") + "</div>" : "") +
      '<div class="sec"><h2>' + (M.productos.length ? "Tus productos" : "Productos") + '</h2></div><div class="pgrid" id="v-grid"></div></div><div class="card cart only-pos" id="v-cart"></div></div>' +
      '<div class="cartbar hidden-pos" id="v-bar"></div>';
    var q = $("#v-q", v);
    q.oninput = pintarGrid;
    q.onkeydown = function (e) {
      if (e.key !== "Enter") return; e.preventDefault();
      var val = q.value.trim(); if (!val) return;
      var p = M.porCodigo(val);
      if (!p) { var r = buscar(M.productos, val); if (r.length === 1) p = r[0] }
      if (p) { agregar(p); q.value = ""; pintarGrid() } else codigoDesconocido(val);
    };
    $("#v-esc", v).onclick = function () { M.escanear(function (c) { var p = M.porCodigo(c); if (p) agregar(p); else codigoDesconocido(c) }, { titulo: "Escanear para vender" }) };
    if ($("#v-cats", v)) $("#v-cats", v).onclick = function (e) { var b = e.target.closest(".tile"); if (!b) return; catVenta = b.dataset.c; $$(".tile", v).forEach(function (x) { x.classList.toggle("on", x === b) }); pintarGrid() };
    pintarGrid(); pintarCarrito();
    function pintarGrid() {
      var lista = buscar(M.productos, q.value); if (catVenta && !q.value) lista = lista.filter(function (p) { return p.categoria === catVenta });
      var g = $("#v-grid", v);
      if (!M.productos.length) { g.innerHTML = '<div class="card empty" style="grid-column:1/-1"><div class="ic">' + ic("package", 40, 1.5) + '</div><b>No tienes productos todavía</b>Agrégalos en Productos para poder venderlos.<div class="mt"><a class="btn" href="#/productos">Ir a Productos</a></div></div>'; return }
      if (!lista.length) { g.innerHTML = '<div class="empty" style="grid-column:1/-1"><b>Sin resultados</b>Prueba con otra palabra o escanea el código.</div>'; return }
      g.innerHTML = lista.slice(0, 80).map(function (p) {
        var st = p.existencia <= 0 ? '<span class="badge bad">Agotado</span>' : p.minimo > 0 && p.existencia <= p.minimo ? '<span class="badge warn">Quedan ' + M.cant(p.existencia, p.unidad) + "</span>" : "";
        return '<button class="pcard" data-p="' + p.id + '"><span class="pimg">' + imgOIcono(p, 44) + "</span>" + (st ? '<span class="st">' + st + "</span>" : "") + '<span class="nm">' + esc(p.nombre) + '</span><span class="pr">' + money(p.precio) +
          (p.unidad !== "pza" ? " <small>/ " + M.unidad(p.unidad).c + "</small>" : "") + '</span><span class="pbtn">' + ic("plus", 16, 2.2) + "Agregar</span></button>";
      }).join("");
      $$(".pcard", g).forEach(function (b) { b.onclick = function () { agregar(M.porId(b.dataset.p)) } });
    }
  };
  function codigoDesconocido(code) {
    // Dueño/encargado: se busca en el catálogo, se pone precio y se agrega a la venta en el mismo paso.
    if (puedeInventario()) return altaPorCodigo(code, function (p) { if (ruta() === "vender") { agregar(p); render() } });
    M.sonar(false);
    var h = M.hoja('<h2>No tienes ese producto</h2><p class="body">El código <b>' + esc(code) + "</b> no está en tu catálogo.</p>" +
      (puedeInventario() ? '<div class="acts"><button class="btn ghost" data-cerrar>Cancelar</button><button class="btn" id="cd-alta">Darlo de alta y vender</button></div>' : '<p class="muted">Pídele al dueño o encargado que lo dé de alta.</p>'));
    if ($("#cd-alta", h)) $("#cd-alta", h).onclick = function () { formProducto(null, { codigo: code, alGuardar: function (p) { if (ruta() === "vender") { agregar(p); render() } } }) };
  }
  function agregar(p, cant) {
    if (!p) return;
    var dec = M.unidad(p.unidad).dec;
    if (dec && cant == null) return pedirCantidad(p);
    var l = carrito.filter(function (x) { return x.id === p.id })[0];
    if (l) l.cantidad = M.r3(l.cantidad + (cant || 1)); else carrito.push({ id: p.id, cantidad: cant || 1 });
    M.sonar(true); pintarCarrito();
    if (p.existencia - (l ? l.cantidad : cant || 1) < 0) M.toast("Ojo: según el sistema ya no hay " + p.nombre + ". Se venderá igual.");
  }
  function pedirCantidad(p, linea) {
    var u = M.unidad(p.unidad);
    var h = M.hoja('<h2>' + esc(p.nombre) + '</h2><p class="muted">' + money(p.precio) + " por " + u.t + '</p><div class="tabs"><button class="on" data-m="c">Por ' + u.c + '</button><button data-m="d">Por dinero ($)</button></div>' +
      '<form id="pc"><input class="inp big" id="pc-v" inputmode="decimal" autofocus aria-label="Cantidad" value="' + (linea ? linea.cantidad : "") + '" placeholder="0">' +
      '<div class="chips mt" id="pc-r">' + (p.unidad === "kg" ? ["0.25", "0.5", "0.75", "1", "2"] : ["0.5", "1", "2", "5", "10"]).map(function (x) { return '<button type="button" class="chip" data-x="' + x + '">' + x + " " + u.c + "</button>" }).join("") + "</div>" +
      '<p class="total"><span class="muted">Importe</span><b id="pc-t">$0.00</b></p><button class="btn block lg">' + (linea ? "Cambiar" : "Agregar") + "</button></form>");
    var modo = "c", inp = $("#pc-v", h);
    function calc() { var n = M.num(inp.value), c = modo === "c" ? n : n / (p.precio || 1); $("#pc-t", h).textContent = modo === "c" ? money(n * p.precio) : M.cant(c, p.unidad); return M.r3(c) }
    inp.oninput = calc;
    $$(".tabs button", h).forEach(function (b) { b.onclick = function () { modo = b.dataset.m; $$(".tabs button", h).forEach(function (x) { x.classList.toggle("on", x === b) }); $("#pc-r", h).classList.toggle("hide", modo === "d"); inp.value = ""; calc(); inp.focus() } });
    $("#pc-r", h).onclick = function (e) { var b = e.target.closest("[data-x]"); if (b) { inp.value = b.dataset.x; calc() } };
    calc();
    $("#pc", h).onsubmit = function (e) {
      e.preventDefault(); var c = calc(); if (!(c > 0)) return M.toast("Escribe una cantidad", "bad");
      M.cerrarHoja();
      if (linea) { linea.cantidad = c; pintarCarrito() } else agregar(p, c);
    };
  }
  function lineasCarrito() {
    return carrito.map(function (l) { var p = M.porId(l.id); return p ? { l: l, p: p, imp: M.r2(l.cantidad * p.precio) } : null }).filter(Boolean);
  }
  function htmlCarrito() {
    var ls = lineasCarrito(), tot = ls.reduce(function (s, x) { return s + x.imp }, 0);
    var head = '<div class="carthead"><div><small>Venta actual</small><b>' + (ls.length ? ls.length + (ls.length === 1 ? " producto" : " productos") : "Nueva venta") + '</b></div><span class="avatar" style="width:40px;height:40px">' + ic("shopping-cart", 20) + "</span></div>";
    if (!ls.length) return head + '<div class="empty"><div class="ic">' + ic("scan-barcode", 40, 1.5) + '</div><b>Sin productos</b>Escanea o toca un producto para agregarlo.</div>';
    var piezas = ls.reduce(function (s, x) { return s + (M.unidad(x.p.unidad).dec ? 1 : x.l.cantidad) }, 0);
    return head + '<div class="lines">' + ls.map(function (x, i) {
      var dec = M.unidad(x.p.unidad).dec;
      return '<div class="line"><span class="no">' + (i + 1) + '</span><div class="t"><b>' + esc(x.p.nombre) + "</b><small>" + money(x.p.precio) + (dec ? " / " + M.unidad(x.p.unidad).c : "") + '</small></div><div class="qty"><button data-menos="' + x.p.id + '" aria-label="Quitar uno">' + ic("minus", 15, 2.2) + '</button><span data-cant="' + x.p.id + '" title="Cambiar cantidad">' +
        M.cant(x.l.cantidad, x.p.unidad).replace(/ pzas?$/, "") + '</span><button data-mas="' + x.p.id + '" aria-label="Agregar uno">' + ic("plus", 15, 2.2) + '</button></div><span class="imp">' + money(x.imp) + '</span><button class="del" data-quitar="' + x.p.id + '" aria-label="Quitar ' + esc(x.p.nombre) + '">' + ic("trash-2", 17) + "</button></div>";
    }).join("") + '</div><div class="resumen"><div class="r"><span>Artículos</span><span>' + M.r3(piezas) + '</span></div><div class="r"><span>Subtotal</span><span>' + money(tot) + "</span></div></div>" +
      '<div class="total"><span>Total</span><b>' + money(tot) + '</b></div><div class="row"><button class="btn alt lg" data-vaciar style="flex:0 0 auto">Vaciar</button><button class="btn ok lg grow" data-cobrar>Cobrar ' + money(tot) + "</button></div>";
  }
  function pintarCarrito() {
    var c = $("#v-cart"); if (c) { c.innerHTML = htmlCarrito(); eventosCarrito(c) }
    var s = $("#sheet .sheet[data-carrito]"); if (s) { s.innerHTML = '<button class="sheet-x" aria-label="Cerrar" data-cerrar>✕</button>' + htmlCarrito(); eventosCarrito(s) }
    var bar = $("#v-bar"); if (bar) {
      var ls = lineasCarrito(), tot = ls.reduce(function (s, x) { return s + x.imp }, 0), n = ls.length;
      bar.innerHTML = n ? '<button class="btn ok block lg" id="v-ver">' + ic("shopping-cart", 20) + n + (n === 1 ? " producto" : " productos") + " · Cobrar " + money(tot) + "</button>" : "";
      if (n) $("#v-ver").onclick = function () { var h = M.hoja(""); h.setAttribute("data-carrito", "1"); pintarCarrito() };
    }
  }
  function eventosCarrito(el) {
    el.onclick = function (e) {
      var t = e.target.closest("button,[data-cant]"); if (!t) return;
      var id = t.dataset.menos || t.dataset.mas || t.dataset.cant, l = carrito.filter(function (x) { return x.id === id })[0], p = M.porId(id);
      if (t.dataset.quitar) { carrito = carrito.filter(function (x) { return x.id !== t.dataset.quitar }); pintarCarrito(); return }
      if (t.hasAttribute("data-vaciar")) { M.confirmar("¿Vaciar la venta?", "Se quitan todos los productos.", "Vaciar", true).then(function (ok) { if (ok) { carrito = []; pintarCarrito() } }); return }
      if (t.hasAttribute("data-cobrar")) return cobrar();
      if (!l || !p) return;
      var dec = M.unidad(p.unidad).dec;
      if (t.dataset.cant) return pedirCantidad(p, l);
      if (t.dataset.mas) l.cantidad = M.r3(l.cantidad + (dec ? 0.5 : 1));
      if (t.dataset.menos) { l.cantidad = M.r3(l.cantidad - (dec ? 0.5 : 1)); if (l.cantidad <= 0) carrito.splice(carrito.indexOf(l), 1) }
      pintarCarrito();
    };
  }
  function cobrar() {
    var ls = lineasCarrito(); if (!ls.length) return;
    var tot = M.r2(ls.reduce(function (s, x) { return s + x.imp }, 0));
    var receta = M.tiene("receta") && ls.some(function (x) { return x.p.atributos && x.p.atributos.requiereReceta });
    var pagos = [["efectivo", ic("wallet", 18) + " Efectivo"], ["tarjeta", ic("credit-card", 18) + " Tarjeta"], ["transferencia", ic("landmark", 18) + " Transferencia"]];
    if (M.tiene("fiado")) pagos.push(["fiado", ic("book-open", 18) + " Fiado"]);
    var h = M.hoja('<h2>Cobrar</h2><div class="total" style="margin-top:0"><span class="muted">Total</span><b>' + money(tot) + "</b></div>" +
      '<div class="pays">' + pagos.map(function (p, i) { return '<button type="button" class="pay' + (i ? "" : " on") + '" data-p="' + p[0] + '">' + p[1] + "</button>" }).join("") + "</div>" +
      '<div id="c-ef"><label class="f"><span>¿Con cuánto paga?</span><input class="inp big" id="c-rec" inputmode="decimal" placeholder="' + M.r2(tot) + '" autofocus></label>' +
      '<div class="chips" id="c-bill"><button type="button" class="chip" data-b="' + tot + '">Exacto</button>' + [20, 50, 100, 200, 500].filter(function (b) { return b >= tot }).slice(0, 4).map(function (b) { return '<button type="button" class="chip" data-b="' + b + '">$' + b + "</button>" }).join("") + '</div><div class="cambio mt hide" id="c-cam"></div></div>' +
      '<div id="c-fi" class="hide"><label class="f"><span>¿Quién se lo lleva fiado?</span><input class="inp" id="c-cli" placeholder="Nombre del cliente"></label></div>' +
      (receta ? '<label class="check note warn"><input type="checkbox" id="c-receta"><span><b>Revisé la receta médica</b><br>Esta venta incluye medicamento que requiere receta.</span></label>' : "") +
      '<button class="btn ok block lg mt" id="c-ok">Confirmar venta</button>');
    var pago = "efectivo", rec = $("#c-rec", h);
    function cambio() {
      var r = M.num(rec.value), c = $("#c-cam", h);
      c.classList.toggle("hide", !(r > 0));
      c.innerHTML = r >= tot ? "<span>Cambio</span><span>" + money(r - tot) + "</span>" : '<span>Faltan</span><span>' + money(tot - r) + "</span>";
      c.style.background = r >= tot ? "" : "var(--bad-soft)"; c.style.color = r >= tot ? "" : "var(--bad)";
    }
    rec.oninput = cambio;
    $("#c-bill", h).onclick = function (e) { var b = e.target.closest("[data-b]"); if (b) { rec.value = b.dataset.b; cambio() } };
    $(".pays", h).onclick = function (e) {
      var b = e.target.closest(".pay"); if (!b) return; pago = b.dataset.p;
      $$(".pay", h).forEach(function (x) { x.classList.toggle("on", x === b) });
      $("#c-ef", h).classList.toggle("hide", pago !== "efectivo"); $("#c-fi", h).classList.toggle("hide", pago !== "fiado");
      if (pago === "fiado") $("#c-cli", h).focus();
    };
    $("#c-ok", h).onclick = function () {
      var r = M.num(rec.value);
      if (pago === "efectivo" && r > 0 && r < tot) return M.toast("Falta dinero: " + money(tot - r), "bad");
      if (pago === "fiado" && !$("#c-cli", h).value.trim()) return M.toast("Escribe el nombre del cliente", "bad");
      if (receta && !$("#c-receta", h).checked) return M.toast("Confirma que revisaste la receta", "bad");
      var venta = {
        id: M.uuid(), negocio_id: M.negocio.id, pago: pago, recibido: pago === "efectivo" ? (r || tot) : tot, creado: new Date().toISOString(),
        cliente: pago === "fiado" ? $("#c-cli", h).value.trim() : "",
        items: ls.map(function (x) { return { producto_id: x.p.id, nombre: x.p.nombre, cantidad: x.l.cantidad, unidad: x.p.unidad, precio: Number(x.p.precio), costo: Number(x.p.costo || 0), importe: x.imp } })
      };
      $("#c-ok", h).disabled = true;
      M.vender(venta).then(function () {
        carrito = []; M.cerrarHoja(); if (ruta() === "vender") render(); pintarContadores();
        ventaLista(venta, tot);
      });
    };
  }
  function ventaLista(venta, tot) {
    var folio = M.folios[venta.id], cambio = venta.pago === "efectivo" ? M.r2(venta.recibido - tot) : 0;
    var txt = M.negocio.nombre + "\n" + (folio ? "Venta #" + folio + "\n" : "") + M.fechaHora(venta.creado) + "\n\n" +
      venta.items.map(function (it) { return M.cant(it.cantidad, it.unidad) + " " + it.nombre + "  " + money(it.importe) }).join("\n") + "\n\nTOTAL " + money(tot) + "\n¡Gracias por su compra!";
    var h = M.hoja('<div class="done"><div class="ok">' + ic("circle-check", 40, 2) + '</div><h2>Venta registrada</h2>' + (cambio > 0 ? '<div class="cambio"><span>Cambio</span><span>' + money(cambio) + "</span></div>" : "") +
      (!folio ? '<p class="muted small mt">Sin internet: se guardó en este celular y se sube sola.</p>' : "") + "</div>" + ticketHtml(venta, tot, folio) +
      '<div class="acts"><a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(txt) + '">' + ic("smartphone", 18) + ' Ticket por WhatsApp</a><button class="btn" data-cerrar autofocus>Nueva venta</button></div>',
      { alCerrar: function () { var q = $("#v-q"); if (q) q.focus() } });
    $("[data-cerrar].btn", h).onclick = function () { M.cerrarHoja(); var q = $("#v-q"); if (q) q.focus() };
  }
  function ticketHtml(venta, tot, folio) {
    return '<div class="ticket mt"><div class="center"><b>' + esc(M.negocio.nombre) + '</b><br><span class="muted">' + (folio ? "Venta #" + folio + " · " : "") + M.fechaHora(venta.creado) + "</span></div><hr style='border:0;border-top:1px dashed var(--line);margin:10px 0'>" +
      venta.items.map(function (it) { return '<div class="tl"><span>' + M.cant(it.cantidad, it.unidad) + " " + esc(it.nombre) + "</span><span>" + money(it.importe) + "</span></div>" }).join("") +
      "<hr style='border:0;border-top:1px dashed var(--line);margin:10px 0'><div class='tl'><b>Total</b><b>" + money(tot) + "</b></div>" +
      '<div class="tl muted"><span>Pago</span><span>' + esc(venta.pago) + (venta.cliente ? " · " + esc(venta.cliente) : "") + "</span></div></div>";
  }

  // =====================================================================
  // PRODUCTOS
  // =====================================================================
  VISTAS.productos = function (v) {
    var cats = categorias().filter(function (c) { return M.productos.some(function (p) { return p.categoria === c }) });
    v.innerHTML = '<div class="pagehead"><h1>Productos <span class="muted" style="font-weight:400">' + M.productos.length + "</span></h1>" +
      (puedeInventario() ? '<div class="row wrap"><button class="btn ghost" id="p-sel">' + ic("circle-check", 18) + (selProd ? " Listo" : " Seleccionar") + '</button><button class="btn alt" id="p-varios">' + ic("package-open", 18) + ' Agregar varios</button><button class="btn alt" id="p-esc">' + ic("scan-barcode", 18) + ' Escanear</button><button class="btn" id="p-nuevo">' + ic("plus", 18, 2.2) + ' Nuevo</button></div>' : "") + "</div>" +
      '<div class="search"><span class="lupa">' + ic("search", 18) + '</span><input class="inp" id="p-q" placeholder="Buscar por nombre, código o categoría" value="' + esc(filtroProd.q) + '" aria-label="Buscar"><button class="ibtn" id="p-esc2" aria-label="Buscar escaneando">' + ic("camera", 20) + '</button></div>' +
      '<div class="chips mt" id="p-f">' + [["todos", "Todos"], ["bajo", "Se acaban"], ["agotados", "Agotados"]].concat(M.tiene("caducidad") ? [["cad", "Con caducidad"]] : []).concat(cats.map(function (c) { return ["c:" + c, c] }))
        .map(function (f) { return '<button class="chip' + (filtroProd.f === f[0] ? " on" : "") + '" data-f="' + esc(f[0]) + '">' + esc(f[1]) + "</button>" }).join("") + "</div>" +
      '<div id="p-lista" class="mt"></div>';
    if ($("#p-nuevo", v)) {
      $("#p-nuevo", v).onclick = function () { formProducto() }; $("#p-esc", v).onclick = escanearAlta;
      $("#p-varios", v).onclick = function () { altaLote() };
      $("#p-sel", v).onclick = function () { selProd = selProd ? null : {}; render() };
    }
    $("#p-esc2", v).onclick = function () { M.escanear(function (c) { var p = M.porCodigo(c); if (p) detalleProducto(p); else if (puedeInventario()) altaPorCodigo(c); else codigoDesconocido(c) }) };
    $("#p-q", v).oninput = function () { filtroProd.q = this.value; pintar() };
    $("#p-q", v).onkeydown = function (e) { if (e.key === "Enter") { var p = M.porCodigo(this.value.trim()); if (p) { detalleProducto(p); this.value = ""; filtroProd.q = ""; pintar() } } };
    $("#p-f", v).onclick = function (e) { var b = e.target.closest(".chip"); if (!b) return; filtroProd.f = b.dataset.f; $$("#p-f .chip", v).forEach(function (x) { x.classList.toggle("on", x === b) }); pintar() };
    pintar();
    function pintar() {
      var f = filtroProd.f, l = buscar(M.productos, filtroProd.q).filter(function (p) {
        if (f === "bajo") return p.existencia > 0 && p.minimo > 0 && p.existencia <= p.minimo;
        if (f === "agotados") return p.existencia <= 0;
        if (f === "cad") return p.maneja_caducidad;
        if (f.indexOf("c:") === 0) return p.categoria === f.slice(2);
        return true;
      });
      var el = $("#p-lista", v);
      if (!M.productos.length) { el.innerHTML = '<div class="card empty"><div class="ic">' + ic("package", 40, 1.5) + '</div><b>Agrega tu primer producto</b>Escanea su código de barras: si es conocido, llenamos el nombre por ti.' + (puedeInventario() ? '<div class="acts" style="justify-content:center"><button class="btn" id="pe-esc">' + ic("scan-barcode", 18) + ' Escanear</button><button class="btn ghost" id="pe-man">Escribir a mano</button></div>' : "") + "</div>";
        if ($("#pe-esc", el)) { $("#pe-esc", el).onclick = escanearAlta; $("#pe-man", el).onclick = function () { formProducto() } } return }
      if (!l.length) { el.innerHTML = '<div class="card empty"><b>Sin resultados</b>Prueba con otra búsqueda o filtro.</div>'; return }
      var cad = M.tiene("caducidad"), lim = l.slice(0, 300);
      var ck = function (p) { return selProd ? '<span class="selchk"><input type="checkbox" tabindex="-1" aria-label="Seleccionar ' + esc(p.nombre) + '"' + (selProd[p.id] ? " checked" : "") + "></span>" : "" };
      productosFiltrados = l;
      el.innerHTML = (selProd ? '<div class="note info"><span class="grow">Toca los productos que quieres cambiar. <a href="#" id="p-todos">' + (l.every(function (p) { return selProd[p.id] }) ? "Quitar todos" : "Seleccionar los " + l.length + " de esta lista") + "</a></span></div>" : "") +
        '<div class="list hidden-desk">' + lim.map(function (p) {
        return '<button class="li' + (selProd && selProd[p.id] ? " sel" : "") + '" data-p="' + p.id + '">' + ck(p) + thumb(p) + '<span class="t"><b class="ellipsis">' + esc(p.nombre) + "</b><small>" + esc(p.categoria || "") + (p.codigo ? " · " + esc(p.codigo) : "") + "</small>" +
          '<span class="row wrap" style="gap:4px;margin-top:4px">' + estadoStock(p) + (cad && p.maneja_caducidad ? badgeCad(proximaCaducidad(p)) : "") + '</span></span><b>' + money(p.precio) + "</b></button>";
      }).join("") + "</div>" +
        '<div class="card only-desk" style="padding:0;overflow:auto"><table class="tbl"><thead><tr><th>Producto</th><th>Categoría</th><th>Existencia</th>' + (cad ? "<th>Caducidad</th>" : "") + '<th class="right">Precio</th>' + (esDueno() ? '<th class="right">Costo</th><th class="right">Ganas</th>' : "") + "</tr></thead><tbody>" +
        lim.map(function (p) {
          var g = p.precio - p.costo;
          return '<tr data-p="' + p.id + '"' + (selProd && selProd[p.id] ? ' class="sel"' : "") + '><td><div class="row">' + ck(p) + thumb(p) + '<div style="min-width:0"><b>' + esc(p.nombre) + '</b><div class="muted xs">' + esc(p.codigo || "Sin código") + "</div></div></div></td><td>" + esc(p.categoria || "") + "</td><td>" + estadoStock(p) + "</td>" +
            (cad ? "<td>" + (p.maneja_caducidad ? badgeCad(proximaCaducidad(p)) || '<span class="muted">—</span>' : '<span class="muted">—</span>') + "</td>" : "") + '<td class="right"><b>' + money(p.precio) + "</b></td>" +
            (esDueno() ? '<td class="right muted">' + money(p.costo) + '</td><td class="right">' + (p.costo > 0 ? money(g) + ' <span class="muted xs">' + Math.round(g / (p.precio || 1) * 100) + "%</span>" : '<span class="muted">—</span>') + "</td>" : "") + "</tr>";
        }).join("") + "</tbody></table></div>" + (l.length > lim.length ? '<p class="muted center small mt">Mostrando 300 de ' + l.length + ". Usa el buscador para encontrar el resto.</p>" : "");
      $$("[data-p]", el).forEach(function (b) { b.onclick = function () {
        if (!selProd) return detalleProducto(M.porId(b.dataset.p));
        if (selProd[b.dataset.p]) delete selProd[b.dataset.p]; else selProd[b.dataset.p] = true; pintar();
      } });
      if ($("#p-todos", el)) $("#p-todos", el).onclick = function (e) {
        e.preventDefault(); var todos = l.every(function (p) { return selProd[p.id] });
        l.forEach(function (p) { if (todos) delete selProd[p.id]; else selProd[p.id] = true }); pintar();
      };
      pintarSelProd();
    }
  };
  // ---------- Editar varios productos a la vez ----------
  var selProd = null, productosFiltrados = [];
  function pintarSelProd() {
    var bar = $("#selbar"); if (bar) bar.parentNode.removeChild(bar);
    if (!selProd || ruta() !== "productos") return;
    var ids = Object.keys(selProd); if (!ids.length) return;
    bar = document.createElement("div"); bar.className = "selbar"; bar.id = "selbar";
    bar.innerHTML = '<span class="grow"><b>' + ids.length + (ids.length === 1 ? " producto" : " productos") + "</b></span>" +
      '<button class="btn sm ghost" data-sb="quitar">' + ic("trash-2", 16) + ' <span class="solo-amplio">Quitar</span></button><button class="btn sm" data-sb="editar">' + ic("pencil", 16) + " Cambiar en lote</button>" +
      '<button class="ibtn" data-sb="x" aria-label="Quitar selección">✕</button>';
    document.body.appendChild(bar);
    bar.onclick = function (e) {
      var b = e.target.closest("[data-sb]"); if (!b) return;
      if (b.dataset.sb === "x") { selProd = {}; render(); return }
      if (b.dataset.sb === "editar") return editarLote(Object.keys(selProd));
      if (b.dataset.sb === "quitar") {
        var ids2 = Object.keys(selProd);
        M.confirmar("¿Quitar " + ids2.length + " productos del catálogo?", "Ya no aparecerán para vender. Su historial se conserva.", "Quitar", true).then(function (ok) {
          if (ok) aplicarLote(ids2, { activo: false }, ids2.length + " productos quitados");
        });
      }
    };
  }
  function aplicarLote(ids, cambios, msg) {
    return M.sb.rpc("mos_productos_lote", { n: M.negocio.id, ids: ids, p: cambios }).then(function (r) {
      if (r.error) return M.error(r.error);
      M.cerrarHoja(); selProd = {};
      return M.cargarProductos().then(function () { M.toast(msg + " ✓", "ok"); render() });
    });
  }
  function editarLote(ids) {
    var ps = ids.map(M.porId).filter(Boolean);
    var h = M.hoja('<h2>' + ic("pencil", 22) + " Cambiar " + ps.length + ' productos</h2><p class="body small">Sólo se cambia lo que llenes; lo demás se queda igual.</p><form id="el" novalidate>' +
      '<div class="card" style="padding:12px"><label class="f" style="margin:0 0 8px"><span>Precio de venta</span><select class="inp" name="pmodo"><option value="">No cambiar</option><option value="fijo">Poner el mismo precio a todos</option><option value="sube">Subir un porcentaje</option><option value="baja">Bajar un porcentaje</option></select></label>' +
      '<input class="inp hide" name="pval" inputmode="decimal" placeholder=""><p class="xs muted hide" id="el-ej" style="margin:6px 0 0"></p></div>' +
      '<div class="grid2 mt"><label class="f"><span>Te cuesta</span><input class="inp" name="costo" inputmode="decimal" placeholder="No cambiar"></label>' +
      '<label class="f"><span>Avísame cuando queden</span><input class="inp" name="minimo" inputmode="decimal" placeholder="No cambiar"></label></div>' +
      '<label class="f"><span>Categoría</span><input class="inp" name="categoria" list="el-cats" placeholder="No cambiar"><datalist id="el-cats">' + categorias().map(function (c) { return '<option value="' + esc(c) + '">' }).join("") + "</datalist></label>" +
      (M.tiene("caducidad") ? '<label class="f"><span>¿Caducan?</span><select class="inp" name="cad"><option value="">No cambiar</option><option value="si">Sí, estos productos caducan</option><option value="no">No caducan</option></select></label>' : "") +
      '<details class="small"><summary>Ver los ' + ps.length + ' productos</summary><p class="muted">' + ps.map(function (p) { return esc(p.nombre) + " (" + money(p.precio) + ")" }).join(" · ") + "</p></details>" +
      '<div class="acts"><button type="button" class="btn ghost" data-cerrar>Cancelar</button><button class="btn" id="el-ok">Aplicar a ' + ps.length + "</button></div></form>", { ancha: true });
    var f = $("#el", h);
    function ejemplo() {
      var m = f.pmodo.value, v = M.num(f.pval.value), p = ps[0];
      f.pval.classList.toggle("hide", !m); $("#el-ej", h).classList.toggle("hide", !m || !v);
      f.pval.placeholder = m === "fijo" ? "Ej. 25" : "Ej. 10 (por ciento)";
      if (!m || !v || !p) return;
      var nuevo = m === "fijo" ? v : Math.round(p.precio * (1 + (m === "sube" ? v : -v) / 100) * 2) / 2;
      $("#el-ej", h).textContent = "Ejemplo: " + p.nombre + " pasa de " + money(p.precio) + " a " + money(nuevo) + ".";
    }
    f.pmodo.onchange = f.pval.oninput = ejemplo;
    f.onsubmit = function (e) {
      e.preventDefault(); var c = {}, m = f.pmodo.value, v = M.num(f.pval.value);
      if (m) { if (!(v > 0)) return M.toast("Escribe el precio o el porcentaje", "bad"); if (m === "fijo") c.precio = v; else c.precio_pct = m === "sube" ? v : -v }
      if (f.costo.value.trim()) c.costo = M.num(f.costo.value);
      if (f.minimo.value.trim()) c.minimo = M.num(f.minimo.value);
      if (f.categoria.value.trim()) c.categoria = f.categoria.value.trim();
      if (f.cad && f.cad.value) c.maneja_caducidad = f.cad.value === "si";
      if (!Object.keys(c).length) return M.toast("No llenaste nada para cambiar", "bad");
      $("#el-ok", h).disabled = true;
      aplicarLote(ids, c, ps.length + " productos actualizados");
    };
  }
  // ---------- Agregar varios productos nuevos de una vez ----------
  var alta = null;
  function altaLote() { alta = alta || { filas: [] }; altaPintar() }
  M.altaLoteAgregar = function (code) { altaAgregar(code) };
  function altaAgregar(code) {
    code = String(code || "").trim(); if (!alta || !code) return;
    if ($("#al-l")) altaLeer();   // guarda lo escrito ANTES de mover los renglones
    if (M.porCodigo(code)) { M.sonar(false); return M.toast("Ya tienes ese producto: " + M.porCodigo(code).nombre, "bad") }
    var ya = alta.filas.filter(function (f) { return f.codigo === code })[0];
    var camara = !!$("#scan-man");   // con la cámara abierta se sigue escaneando; la lista se ve al cerrarla
    if (ya) { ya.existencia = M.r3(M.num(ya.existencia) + 1); M.sonar(true); if (camara) return M.toast("+1 " + (ya.nombre || ya.codigo)); return altaPintar(true) }
    var fila = { codigo: code, nombre: "", categoria: "", precio: "", costo: "", existencia: "", caducidad: "", buscando: true };
    alta.filas.unshift(fila); M.sonar(true); if (!camara) altaPintar(true);
    M.buscarCodigo(code).then(function (r) {
      if (!alta) return;
      if ($("#al-l")) altaLeer();   // primero guarda lo que ya escribieron, luego completa con el catálogo
      fila.buscando = false;
      if (r) { fila.nombre = String(fila.nombre || "").trim() || r.nombre; fila.categoria = String(fila.categoria || "").trim() || r.categoria || ""; fila.imagen = r.imagen || ""; fila.marca = r.marca || ""; fila.cat = true }
      if (!$("#scan-man")) altaPintar(true); else if (r) M.toast("✓ " + r.nombre);
    });
  }
  function altaLeer() {
    $$("#al-l [data-i]").forEach(function (c) {
      var f = alta.filas[+c.dataset.i]; if (!f) return;
      $$("[data-k]", c).forEach(function (x) { f[x.dataset.k] = x.value });
    });
  }
  function altaPintar(sinLeer) {
    if (!sinLeer && $("#al-l")) altaLeer();
    var cad = M.tiene("caducidad"), F = alta.filas;
    var h = M.hoja('<div id="altalote"></div><h2>' + ic("package-open", 22) + ' Agregar varios productos</h2><p class="body small">Escanea uno tras otro (cámara o pistola) y llena precios y cantidades. Los que ya existen en el catálogo salen con su nombre.</p>' +
      '<div class="row wrap"><button class="btn" id="al-esc">' + ic("scan-barcode", 18) + ' Escanear uno tras otro</button><form id="al-man" class="row grow" style="min-width:220px"><input class="inp" placeholder="O escribe el código" inputmode="numeric"><button class="btn alt">OK</button></form>' +
      '<button class="btn ghost" id="al-sin">＋ Sin código</button></div>' +
      '<div id="al-l" class="mt">' + (F.length ? F.map(function (f, i) {
        return '<div class="card" style="padding:12px;margin-bottom:10px" data-i="' + i + '"><div class="row"><span class="thumb">' + imgOIcono({ imagen: f.imagen, categoria: f.categoria }, 22) + '</span><div class="grow">' +
          '<input class="inp" data-k="nombre" value="' + esc(f.nombre) + '" placeholder="' + (f.buscando ? "Buscando en el catálogo…" : "Nombre del producto") + '"><small class="muted">' + (f.codigo ? esc(f.codigo) + (f.cat ? " · del catálogo" : f.buscando ? "" : " · nuevo: escribe el nombre") : "Sin código") + "</small></div>" +
          '<button class="ibtn" data-quitar="' + i + '" aria-label="Quitar">✕</button></div>' +
          '<div class="al-grid mt" style="margin-top:8px"><label class="f" style="margin:0"><span>Precio *</span><input class="inp" data-k="precio" inputmode="decimal" value="' + esc(f.precio) + '" placeholder="$0"></label>' +
          '<label class="f" style="margin:0"><span>Te cuesta</span><input class="inp" data-k="costo" inputmode="decimal" value="' + esc(f.costo) + '" placeholder="$0"></label>' +
          '<label class="f" style="margin:0"><span>Tienes</span><input class="inp" data-k="existencia" inputmode="decimal" value="' + esc(f.existencia) + '" placeholder="0"></label>' +
          (cad ? '<label class="f" style="margin:0"><span>Caduca</span><input class="inp" type="date" data-k="caducidad" value="' + esc(f.caducidad) + '"></label>' : "") +
          '<label class="f" style="margin:0"><span>Categoría</span><input class="inp" data-k="categoria" list="al-cats" value="' + esc(f.categoria) + '"></label></div></div>';
      }).join("") : '<div class="card empty"><div class="ic">' + ic("scan-barcode", 40, 1.5) + "</div><b>Escanea tu primer producto</b>Puedes escanear muchos seguidos.</div>") + "</div>" +
      '<datalist id="al-cats">' + categorias().map(function (c) { return '<option value="' + esc(c) + '">' }).join("") + "</datalist>" +
      (F.length ? '<div class="acts"><button class="btn ghost" id="al-vaciar">Empezar de nuevo</button><button class="btn" id="al-ok">' + ic("badge-check", 17) + " Guardar " + F.length + (F.length === 1 ? " producto" : " productos") + "</button></div>" : ""), { ancha: true });
    $("#al-esc", h).onclick = function () { altaLeer(); M.escanear(function (c) { altaAgregar(c) }, { continuo: true, titulo: "Escanea los productos nuevos", alCerrar: function () { altaPintar() } }) };
    $("#al-man", h).onsubmit = function (e) { e.preventDefault(); altaAgregar($("input", this).value) };
    $("#al-sin", h).onclick = function () { altaLeer(); alta.filas.unshift({ codigo: "", nombre: "", categoria: "", precio: "", costo: "", existencia: "", caducidad: "" }); altaPintar(true) };
    $("#al-l", h).onclick = function (e) { var b = e.target.closest("[data-quitar]"); if (b) { altaLeer(); alta.filas.splice(+b.dataset.quitar, 1); altaPintar(true) } };
    if ($("#al-vaciar", h)) $("#al-vaciar", h).onclick = function () { alta = { filas: [] }; altaPintar() };
    if ($("#al-ok", h)) $("#al-ok", h).onclick = function () { altaLeer(); altaGuardar(this) };
  }
  function altaGuardar(btn) {
    var F = alta.filas, mal = F.filter(function (f) { return !String(f.nombre).trim() || !(M.num(f.precio) > 0) });
    if (mal.length) return M.toast(mal.length + (mal.length === 1 ? " producto no tiene" : " productos no tienen") + " nombre o precio", "bad");
    var cad = M.tiene("caducidad");
    var faltaFecha = cad && F.some(function (f) { return M.num(f.existencia) > 0 && PERECEDEROS.indexOf(f.categoria) >= 0 && !f.caducidad });
    (faltaFecha ? M.confirmar("Faltan fechas de caducidad", "Algunos productos que suelen caducar no tienen fecha. Sin fecha no te podremos avisar. ¿Guardar así?", "Guardar así") : Promise.resolve(true)).then(function (ok) {
      if (!ok) return; btn.disabled = true; btn.textContent = "Guardando…";
      M.sb.from("mos_productos").insert(F.map(function (f) {
        return { negocio_id: M.negocio.id, nombre: String(f.nombre).trim().slice(0, 120), codigo: f.codigo || null, categoria: String(f.categoria || "").trim() || "General", unidad: M.unidadesNegocio()[0],
          precio: M.r2(M.num(f.precio)), costo: M.r2(M.num(f.costo)), minimo: M.giro.alertas.minimo, maneja_caducidad: !!(cad && (f.caducidad || PERECEDEROS.indexOf(f.categoria) >= 0)),
          imagen: f.imagen || "", atributos: f.marca ? { marca: f.marca } : {} };
      })).select().then(function (r) {
        if (r.error) throw r.error;
        var nuevos = r.data || [], items = [];
        nuevos.forEach(function (p, i) {
          M.productos.push(p); var f = F[i];
          if (p.codigo && !f.cat) M.aportarCatalogo({ codigo: p.codigo, nombre: p.nombre, categoria: p.categoria });
          if (M.num(f.existencia) > 0) items.push({ producto_id: p.id, cantidad: M.r3(M.num(f.existencia)), costo: p.costo, caducidad: f.caducidad || "" });
        });
        M.productos.sort(function (a, b) { return a.nombre.localeCompare(b.nombre) });
        var ent = items.length ? M.sb.rpc("mos_entrada", { p: { negocio_id: M.negocio.id, origen: "escaner", items: items } }).then(function (x) { if (x.error) throw x.error }) : Promise.resolve();
        return ent.then(function () { return Promise.all([M.cargarProductos(), cargarLotes()]) }).then(function () {
          var n = nuevos.length; alta = null; M.cerrarHoja(); M.toast(n + (n === 1 ? " producto agregado" : " productos agregados") + " ✓", "ok"); render();
        });
      }).catch(function (e) { btn.disabled = false; btn.textContent = "Guardar"; M.error(e) });
    });
  }
  // Escanear para dar de alta (o abrir si ya existe)
  function escanearAlta() {
    M.escanear(function (c) {
      var p = M.porCodigo(c);
      if (p) { M.toast("Ya lo tienes: " + p.nombre); detalleProducto(p) }
      else altaPorCodigo(c, function () { setTimeout(function () { M.toast("Listo ✓ Escanea el siguiente", "ok"); escanearAlta() }, 300) });
    }, { titulo: "Escanear producto nuevo" });
  }

  // ---------- Alta por código: busca en el catálogo de productos ya registrados ----------
  var PERECEDEROS = ["Lácteos", "Salchichonería", "Pan", "Frutas y verduras", "Congelados", "Bebés"];
  function altaPorCodigo(code, alGuardar) {
    var ya = M.porCodigo(code); if (ya) { M.cerrarHoja(); if (alGuardar) alGuardar(ya); return }
    M.hoja('<h2>Buscando el producto…</h2><p class="muted">Código ' + esc(code) + '</p><div class="spin" style="margin:24px auto"></div>');
    M.buscarCodigo(code).then(function (r) {
      if (!$("#sheet")) return; // la cerró
      if (r) altaRapida(Object.assign({}, r, { codigo: code }), alGuardar);
      else formProducto(null, { codigo: code, yaBuscado: true, alGuardar: alGuardar });
    });
  }
  // Tarjeta rápida: el producto ya viene (nombre, marca, foto, categoría); sólo pones el precio.
  function altaRapida(c, alGuardar) {
    var cad = M.tiene("caducidad"), perece = cad && PERECEDEROS.indexOf(c.categoria) >= 0;
    var h = M.hoja('<div class="row" style="align-items:flex-start;gap:14px;padding-right:40px">' +
      '<span class="thumb" style="width:76px;height:76px;flex:none;background:#fff;border:1px solid var(--line)">' + imgOIcono(c, 36) + "</span>" +
      '<div class="grow"><span class="badge info">✓ Producto encontrado</span><h2 style="margin:6px 0 2px;font-size:18px">' + esc(c.nombre) + '</h2><span class="muted small">' +
      esc([c.marca, c.presentacion].filter(Boolean).join(" · ")) + (c.categoria ? ' · <span class="badge">' + esc(c.categoria) + "</span>" : "") + "</span></div></div>" +
      '<form id="ar" class="mt" novalidate><label class="f"><span>¿A cuánto lo vendes?</span><input class="inp big" name="precio" inputmode="decimal" placeholder="$0.00" autofocus></label>' +
      '<div class="grid2"><label class="f"><span>Te cuesta <span class="muted">(opcional)</span></span><input class="inp" name="costo" inputmode="decimal" placeholder="$0.00"></label>' +
      '<label class="f"><span>¿Cuántos tienes? <span class="muted">(opcional)</span></span><input class="inp" name="existencia" inputmode="decimal" placeholder="0"></label></div>' +
      (cad ? '<label class="check" style="padding-top:0"><input type="checkbox" name="caduca"' + (perece ? " checked" : "") + '><span><b>Caduca</b> <span class="muted small">— te avisamos antes de que se venza</span></span></label>' +
        '<label class="f' + (perece ? "" : " hide") + '" id="ar-cadw"><span>Fecha de caducidad de lo que tienes</span><input class="inp" type="date" name="caducidad"></label>' : "") +
      '<div class="acts"><button type="button" class="btn ghost" id="ar-mas">Cambiar nombre u otros datos</button><button class="btn" id="ar-ok">Guardar</button></div>' +
      '<p class="muted xs center" style="margin-top:10px">Datos del producto: Open Food Facts y tiendas Mostrador</p></form>');
    var f = $("#ar", h);
    if (f.caduca) f.caduca.onchange = function () { $("#ar-cadw", h).classList.toggle("hide", !this.checked) };
    $("#ar-mas", h).onclick = function () {
      formProducto(null, { codigo: c.codigo, nombre: c.nombre, categoria: c.categoria, imagen: c.imagen, precio: f.precio.value, costo: f.costo.value, caducidad: f.caduca && f.caduca.checked, yaBuscado: true, alGuardar: alGuardar });
    };
    f.onsubmit = function (e) {
      e.preventDefault();
      var precio = M.r2(M.num(f.precio.value)); if (!(precio > 0)) { f.precio.focus(); return M.toast("Escribe el precio de venta", "bad") }
      var caduca = !!(f.caduca && f.caduca.checked), exi = M.r3(M.num(f.existencia.value)), fecha = caduca ? f.caducidad.value : "";
      if (caduca && exi > 0 && !fecha) return M.toast("Pon la fecha de caducidad de lo que tienes", "bad");
      $("#ar-ok", h).disabled = true;
      crearProducto({ nombre: c.nombre, codigo: c.codigo, categoria: c.categoria || "General", unidad: M.unidadesNegocio()[0], precio: precio, costo: M.r2(M.num(f.costo.value)),
        minimo: M.giro.alertas.minimo, maneja_caducidad: caduca, atributos: c.marca ? { marca: c.marca } : {}, imagen: c.imagen || "" }, exi, fecha).then(function (prod) {
        M.cerrarHoja(); M.toast(prod.nombre + " agregado ✓", "ok");
        if (alGuardar) alGuardar(prod); else render();
      }).catch(function (er) { if ($("#ar-ok", h)) $("#ar-ok", h).disabled = false; M.error(er) });
    };
  }
  // Guarda un producto nuevo, su existencia inicial y lo comparte (sin precio) con el catálogo de otras tiendas.
  function crearProducto(d, exi, cad) {
    return M.sb.from("mos_productos").insert(Object.assign({ negocio_id: M.negocio.id }, d)).select().single().then(function (r) {
      if (r.error) throw r.error;
      var prod = r.data;
      M.productos.push(prod); M.productos.sort(function (a, b) { return a.nombre.localeCompare(b.nombre) });
      if (d.codigo) M.aportarCatalogo({ codigo: d.codigo, nombre: d.nombre, marca: (d.atributos && d.atributos.marca) || "", categoria: d.categoria, imagen: d.imagen || "" });
      if (!(exi > 0)) return prod;
      return M.sb.rpc("mos_entrada", { p: { negocio_id: M.negocio.id, origen: "manual", items: [{ producto_id: prod.id, cantidad: exi, costo: d.costo, caducidad: d.maneja_caducidad ? cad : "" }] } }).then(function (r2) {
        if (r2.error) throw r2.error; prod.existencia = exi; return cargarLotes().then(function () { return prod });
      });
    });
  }

  function formProducto(p, opts) {
    opts = opts || {}; var nuevo = !p; p = p || { nombre: opts.nombre || "", codigo: opts.codigo || "", categoria: opts.categoria || "", unidad: opts.unidad || M.unidadesNegocio()[0], precio: opts.precio || "", costo: opts.costo || "", minimo: M.giro.alertas.minimo, maneja_caducidad: M.tiene("caducidad") && !!opts.caducidad, atributos: {} };
    var attrs = (M.giro.atributos || []).filter(function (a) { return !a.capacidad || M.tiene(a.capacidad) });
    var h = M.hoja('<h2>' + (nuevo ? "Nuevo producto" : "Editar producto") + '</h2><form id="fp" novalidate>' +
      '<label class="f"><span>Código de barras</span><div class="row"><input class="inp" name="codigo" inputmode="numeric" value="' + esc(p.codigo || "") + '" placeholder="Escanéalo o escríbelo"><button type="button" class="btn alt" id="fp-esc" aria-label="Escanear">' + ic("camera", 20) + '</button></div><small id="fp-off"></small></label>' +
      '<label class="f"><span>Nombre *</span><input class="inp" name="nombre" value="' + esc(p.nombre) + '" placeholder="Ej. Leche entera 1 L" required' + (p.codigo ? "" : " autofocus") + "></label>" +
      '<div class="grid2"><label class="f"><span>Categoría</span><input class="inp" name="categoria" list="fp-cats" value="' + esc(p.categoria || "") + '" placeholder="Elige o escribe"><datalist id="fp-cats">' + categorias().map(function (c) { return '<option value="' + esc(c) + '">' }).join("") + "</datalist></label>" +
      '<label class="f"><span>Se vende por</span><select class="inp" name="unidad">' + M.unidadesNegocio().concat(M.unidadesNegocio().indexOf(p.unidad) < 0 ? [p.unidad] : []).map(function (u) { return '<option value="' + u + '"' + (u === p.unidad ? " selected" : "") + ">" + M.unidad(u).t + "</option>" }).join("") + "</select></label></div>" +
      '<div class="grid2"><label class="f"><span>Precio de venta *</span><input class="inp" name="precio" inputmode="decimal" value="' + esc(p.precio) + '" placeholder="$0.00"></label>' +
      '<label class="f"><span>Te cuesta</span><input class="inp" name="costo" inputmode="decimal" value="' + esc(p.costo || "") + '" placeholder="$0.00"><small id="fp-gan"></small></label></div>' +
      '<div class="grid2"><label class="f"><span>Avísame cuando queden</span><input class="inp" name="minimo" inputmode="decimal" value="' + esc(p.minimo) + '"><small>Se marca “Se acaba”.</small></label>' +
      (nuevo ? '<label class="f"><span>¿Cuántos tienes hoy?</span><input class="inp" name="existencia" inputmode="decimal" placeholder="0"></label>' : "<span></span>") + "</div>" +
      (M.tiene("caducidad") ? '<label class="check"><input type="checkbox" name="maneja_caducidad"' + (p.maneja_caducidad ? " checked" : "") + '><span><b>Este producto caduca</b><br><span class="muted small">Te pediremos la fecha al recibirlo y te avisamos antes de que se venza.</span></span></label>' +
        (nuevo ? '<label class="f' + (p.maneja_caducidad ? "" : " hide") + '" id="fp-cadw"><span>Fecha de caducidad de lo que tienes</span><input class="inp" type="date" name="caducidad" min="' + M.hoyISO(new Date(Date.now() - 864e5 * 365)) + '"></label>' : "") : "") +
      attrs.map(function (a) {
        var val = (p.atributos || {})[a.k];
        return a.tipo === "si-no" ? '<label class="check"><input type="checkbox" name="at_' + a.k + '"' + (val ? " checked" : "") + "><span><b>" + esc(a.t) + "</b></span></label>"
          : '<label class="f"><span>' + esc(a.t) + '</span><input class="inp" name="at_' + a.k + '" value="' + esc(val || "") + '" placeholder="' + esc(a.ej || "") + '"></label>';
      }).join("") +
      '<div class="acts">' + (nuevo ? '<button type="button" class="btn ghost" data-cerrar>Cancelar</button>' : '<button type="button" class="btn ghost" id="fp-del">Quitar del catálogo</button>') + '<button class="btn" id="fp-ok">Guardar</button></div></form>', {});
    var f = $("#fp", h);
    function gan() { var pr = M.num(f.precio.value), co = M.num(f.costo.value); $("#fp-gan", h).textContent = pr > 0 && co > 0 ? "Ganas " + money(pr - co) + " (" + Math.round((pr - co) / pr * 100) + "%)" : "" }
    f.precio.oninput = f.costo.oninput = gan; gan();
    if (f.maneja_caducidad && $("#fp-cadw", h)) f.maneja_caducidad.onchange = function () { $("#fp-cadw", h).classList.toggle("hide", !this.checked) };
    function buscarOFF() {
      var c = f.codigo.value.trim(); if (!c || f.nombre.value.trim()) return;
      $("#fp-off", h).textContent = "Buscando el producto…";
      M.buscarCodigo(c).then(function (r) {
        if (!$("#fp-off", h)) return;
        if (r && !f.nombre.value.trim()) {
          f.nombre.value = r.nombre; f.dataset.imagen = r.imagen || ""; if (r.categoria && !f.categoria.value) f.categoria.value = r.categoria;
          $("#fp-off", h).textContent = "✓ Lo encontramos. Revisa el nombre."; f.precio.focus();
        } else if (!r) { $("#fp-off", h).textContent = "No está en el catálogo; escribe el nombre una sola vez."; if (!f.nombre.value.trim()) f.nombre.focus() }
        else $("#fp-off", h).textContent = "";
      });
    }
    if (opts.imagen) f.dataset.imagen = opts.imagen;
    f.codigo.onchange = buscarOFF;
    if (nuevo && p.codigo && !p.nombre && !opts.yaBuscado) buscarOFF();
    if (nuevo && p.codigo && !p.nombre && opts.yaBuscado) { $("#fp-off", h).textContent = "No está en el catálogo; escríbelo una sola vez y se guarda para la próxima."; f.nombre.focus() }
    $("#fp-esc", h).onclick = function () {
      var guardado = leerForm();
      function reabrir(extra) { if (nuevo) formProducto(null, Object.assign({}, opts, guardado, extra)); else formProducto(Object.assign({}, p, guardado, extra), opts) }
      M.escanear(function (c) { reabrir({ codigo: c }) }, { alCerrar: function () { reabrir({}) } });
    };
    function leerForm() { return { nombre: f.nombre.value, categoria: f.categoria.value, unidad: f.unidad.value, precio: f.precio.value, costo: f.costo.value } }
    if ($("#fp-del", h)) $("#fp-del", h).onclick = function () {
      M.confirmar("¿Quitar " + p.nombre + "?", "Ya no aparecerá para vender. Su historial se conserva.", "Quitar", true).then(function (ok) {
        if (!ok) return;
        M.sb.from("mos_productos").update({ activo: false }).eq("id", p.id).then(function (r) {
          if (r.error) return M.error(r.error);
          M.productos = M.productos.filter(function (x) { return x.id !== p.id }); M.toast("Producto quitado"); render();
        });
      });
    };
    f.onsubmit = function (e) {
      e.preventDefault();
      var d = { nombre: f.nombre.value.trim(), codigo: f.codigo.value.trim() || null, categoria: f.categoria.value.trim() || "General", unidad: f.unidad.value,
        precio: M.r2(M.num(f.precio.value)), costo: M.r2(M.num(f.costo.value)), minimo: M.r3(M.num(f.minimo.value)),
        maneja_caducidad: !!(f.maneja_caducidad && f.maneja_caducidad.checked), atributos: Object.assign({}, p.atributos || {}) };
      attrs.forEach(function (a) { var el = f["at_" + a.k]; d.atributos[a.k] = a.tipo === "si-no" ? el.checked : el.value.trim() });
      if (!d.nombre) return M.toast("Escribe el nombre", "bad");
      if (!(d.precio > 0)) return M.toast("Escribe el precio de venta", "bad");
      if (d.codigo) { var otro = M.porCodigo(d.codigo); if (otro && otro.id !== p.id) return M.toast("Ese código ya es de: " + otro.nombre, "bad") }
      var exi = nuevo ? M.r3(M.num(f.existencia.value)) : 0, cad = nuevo && f.caducidad ? f.caducidad.value : "";
      if (nuevo && d.maneja_caducidad && exi > 0 && !cad) return M.toast("Pon la fecha de caducidad de lo que tienes", "bad");
      if (nuevo && f.dataset.imagen) d.imagen = f.dataset.imagen;
      $("#fp-ok", h).disabled = true;
      var q = nuevo ? crearProducto(d, exi, cad) : M.sb.from("mos_productos").update(d).eq("id", p.id).select().single().then(function (r) {
        if (r.error) throw r.error;
        M.productos = M.productos.map(function (x) { return x.id === r.data.id ? r.data : x }); return r.data;
      });
      q.then(function (prod) {
        M.cerrarHoja(); M.toast(nuevo ? "Producto agregado ✓" : "Cambios guardados ✓", "ok");
        if (opts.alGuardar) opts.alGuardar(prod); else render();
      }).catch(function (er) { $("#fp-ok", h) && ($("#fp-ok", h).disabled = false); M.error(er) });
    };
  }

  function detalleProducto(p) {
    if (!p) return;
    var ls = lotesDe(p), attrs = (M.giro.atributos || []).filter(function (a) { var v = (p.atributos || {})[a.k]; return v && (!a.capacidad || M.tiene(a.capacidad)) });
    var h = M.hoja('<div class="row">' + thumb(p) + '<div class="grow"><h2 style="margin:0">' + esc(p.nombre) + '</h2><span class="muted small">' + esc(p.categoria || "") + (p.codigo ? " · " + esc(p.codigo) : "") + "</span></div></div>" +
      '<div class="kpis mt"><div class="kpi"><span class="muted small">Precio</span><b>' + money(p.precio) + '</b><span class="muted xs">por ' + M.unidad(p.unidad).t + "</span></div>" +
      '<div class="kpi ' + (p.existencia <= 0 ? "bad" : p.minimo > 0 && p.existencia <= p.minimo ? "warn" : "") + '"><span class="muted small">Tienes</span><b>' + M.cant(p.existencia, p.unidad) + '</b><span class="muted xs">aviso al llegar a ' + M.cant(p.minimo, p.unidad) + "</span></div></div>" +
      (attrs.length ? '<div class="card mt small">' + attrs.map(function (a) { var v = p.atributos[a.k]; return '<div class="row between"><span class="muted">' + esc(a.t) + "</span><b>" + (v === true ? "Sí" : esc(v)) + "</b></div>" }).join("") + "</div>" : "") +
      (p.maneja_caducidad ? '<div class="sec" style="margin-top:18px"><h3 style="margin:0">Caducidades</h3></div>' + (ls.length ? '<div class="list">' + ls.map(function (l) {
        var d = M.diasHasta(l.caducidad);
        return '<div class="li"><span class="t"><b>' + M.cant(l.cantidad, p.unidad) + "</b><small>" + (l.caducidad ? "Caduca el " + M.fecha(l.caducidad) : "Sin fecha") + (l.lote ? " · Lote " + esc(l.lote) : "") + (l.cambio_proveedor === "pendiente" ? " · el proveedor lo cambia" : "") + "</small></span>" + badgeCad(d) + "</div>";
      }).join("") + "</div>" : '<p class="muted small">Sin fechas registradas. Se agregan al dar entrada a mercancía.</p>') : "") +
      '<div class="sec" style="margin-top:18px"><h3 style="margin:0">Movimientos recientes</h3></div><div id="dp-mov"><div class="spin" style="margin:16px auto"></div></div>' +
      (puedeInventario() ? '<div class="acts"><button class="btn ghost" id="dp-aj">Corregir existencia</button><button class="btn alt" id="dp-ent">' + ic("truck", 18) + ' Dar entrada</button><button class="btn" id="dp-ed">Editar</button></div>' : ""));
    if ($("#dp-ed", h)) {
      $("#dp-ed", h).onclick = function () { formProducto(p) };
      $("#dp-aj", h).onclick = function () { ajustar(p) };
      $("#dp-ent", h).onclick = function () { M.cerrarHoja(); nuevaEntrada(); agregarLinea(p); location.hash = "#/entradas" };
    }
    var TIPOS = { entrada: "Entrada", venta: "Venta", ajuste: "Corrección", merma: "Merma / salida", devolucion: "Devolución", cancelacion: "Venta cancelada" };
    M.sb.from("mos_movimientos").select("tipo,cantidad,creado,nota").eq("producto_id", p.id).order("creado", { ascending: false }).limit(15).then(function (r) {
      var el = $("#dp-mov", h); if (!el) return;
      var m = r.data || [];
      el.innerHTML = m.length ? '<div class="list">' + m.map(function (x) {
        return '<div class="li"><span class="t"><b>' + (TIPOS[x.tipo] || x.tipo) + "</b><small>" + M.fechaHora(x.creado) + (x.nota ? " · " + esc(x.nota) : "") + '</small></span><b style="color:' + (x.cantidad < 0 ? "var(--bad)" : "var(--ok)") + '">' + (x.cantidad > 0 ? "+" : "") + M.cant(x.cantidad, p.unidad) + "</b></div>";
      }).join("") + "</div>" : '<p class="muted small">Sin movimientos todavía.</p>';
    });
  }
  function ajustar(p) {
    var h = M.hoja('<h2>Corregir existencia</h2><p class="body">' + esc(p.nombre) + '. El sistema dice que tienes <b>' + M.cant(p.existencia, p.unidad) + '</b>.</p><form id="fa"><label class="f"><span>¿Cuántos tienes realmente?</span><input class="inp big" name="real" inputmode="decimal" autofocus></label>' +
      '<label class="f"><span>Motivo</span><select class="inp" name="tipo"><option value="ajuste">Conteo de inventario</option><option value="merma">Se echó a perder / se rompió</option><option value="merma">Robo o faltante</option><option value="ajuste">Otro</option></select></label><button class="btn block lg">Guardar</button></form>');
    $("#fa", h).onsubmit = function (e) {
      e.preventDefault(); var f = this, real = M.num(f.real.value);
      if (f.real.value.trim() === "" || real < 0) return M.toast("Escribe cuántos tienes", "bad");
      var dif = M.r3(real - p.existencia); if (!dif) { M.cerrarHoja(); return }
      M.sb.from("mos_movimientos").insert({ negocio_id: M.negocio.id, producto_id: p.id, tipo: f.tipo.value, cantidad: dif, nota: f.tipo.options[f.tipo.selectedIndex].text }).then(function (r) {
        if (r.error) return M.error(r.error);
        p.existencia = real; M.guardar("mostrador-productos-" + M.negocio.id, M.productos); M.cerrarHoja(); M.toast("Existencia corregida ✓", "ok"); render();
      });
    };
  }

  // =====================================================================
  // ENTRADA DE MERCANCÍA (escáner, factura XML o a mano)
  // =====================================================================
  var proveedores = null;
  function cargarProveedores() {
    if (proveedores) return Promise.resolve(proveedores);
    return M.sb.from("mos_proveedores").select("*").eq("negocio_id", M.negocio.id).order("nombre").then(function (r) { proveedores = r.data || []; return proveedores });
  }
  function nuevaEntrada() { entrada = entrada || { proveedor_id: "", lineas: [], origen: "manual", uuid_cfdi: "", pendientes: [] } }
  // Si el producto ya está en la lista, sólo sube la cantidad (aunque maneje caducidad: se suma al último renglón;
  // para otra fecha distinta está el botón «Otra fecha»). Devuelve la cantidad que queda en ese renglón.
  function agregarLinea(p, cant, costo) {
    nuevaEntrada();
    var ls = entrada.lineas.filter(function (x) { return x.id === p.id }), l = ls[ls.length - 1];
    if (l) { l.cantidad = M.r3(l.cantidad + (cant || 1)); if (costo != null && !l.costo) l.costo = costo; entrada.ultimo = entrada.lineas.indexOf(l); return l.cantidad }
    entrada.lineas.push({ id: p.id, cantidad: cant || 1, costo: costo != null ? costo : Number(p.costo || 0), caducidad: "", cambio: false });
    entrada.ultimo = entrada.lineas.length - 1; return cant || 1;
  }
  function avisoLinea(p, n) { M.toast("+1 " + p.nombre + (n > 1 ? " · llevas " + M.cant(n, p.unidad) : "")) }
  VISTAS.entradas = function (v) {
    nuevaEntrada();
    cargando(v);
    cargarProveedores().then(function () {
      if (ruta() !== "entradas") return;
      var e = entrada, tot = e.lineas.reduce(function (s, l) { return s + l.cantidad * l.costo }, 0);
      v.innerHTML = '<div class="pagehead"><h1>Entrada de mercancía</h1>' + (e.lineas.length ? '<button class="btn ghost sm" id="e-borrar">Empezar de nuevo</button>' : "") + "</div>" +
        '<div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr))"><button class="kpi" id="e-esc" style="border:0;text-align:left;cursor:pointer;font:inherit"><b>' + ic("scan-barcode", 26) + '</b><span>Escanear productos</span><br><span class="muted xs">Uno tras otro, como en caja</span></button>' +
        '<label class="kpi" style="cursor:pointer"><b>' + ic("receipt", 26) + '</b><span>Subir factura XML</span><br><span class="muted xs">La del proveedor (CFDI). Se llena sola</span><input type="file" id="e-xml" accept=".xml,text/xml,application/xml" class="hide"></label>' +
        '<button class="kpi" id="e-man" style="border:0;text-align:left;cursor:pointer;font:inherit"><b>' + ic("search", 26) + '</b><span>Buscar producto</span><br><span class="muted xs">Agregar a mano</span></button>' +
        '<button class="kpi" id="e-foto" style="border:0;text-align:left;cursor:pointer;font:inherit"><b>' + ic("camera", 26) + '</b><span>Foto del ticket</span><br><span class="muted xs">El de Coca, Pepsi, Bimbo… Se lee solo</span></button></div>' +
        '<div class="card mt"><label class="f" style="margin:0"><span>Proveedor</span><div class="row"><select class="inp" id="e-prov"><option value="">Sin proveedor</option>' + proveedores.map(function (p) { return '<option value="' + p.id + '"' + (p.id === e.proveedor_id ? " selected" : "") + ">" + esc(p.nombre) + "</option>" }).join("") + '</select><button class="btn alt" id="e-nprov">＋</button></div></label></div>' +
        (e.pendientes.length ? '<div class="note warn mt"><div class="grow"><b>' + e.pendientes.length + ' productos de la factura no están en tu catálogo.</b><br>Los damos de alta con el costo de la factura y un precio sugerido (+30 %). Luego puedes cambiar el precio.</div></div><div class="list">' + e.pendientes.map(function (c, i) {
          return '<div class="li"><span class="t"><b>' + esc(c.descripcion) + "</b><small>" + (c.codigo ? esc(c.codigo) + " · " : "") + M.cant(c.cantidad, "pza") + " · costo " + money(c.costo) + '</small></span><button class="btn sm alt" data-crear="' + i + '">Revisar</button></div>';
        }).join("") + '</div><button class="btn block mt" id="e-crear-todos">Dar de alta los ' + e.pendientes.length + "</button>" : "") +
        '<div class="sec"><h2>Productos que recibes</h2><span class="muted small">' + e.lineas.length + '</span></div><div id="e-lineas"></div>' +
        (e.lineas.length ? '<div class="card mt"><div class="total" style="margin:0 0 12px"><span class="muted">Total de la compra</span><b>' + money(tot) + '</b></div><button class="btn ok block lg" id="e-guardar">Guardar entrada</button></div>' : "");
      pintarLineas($("#e-lineas", v));
      $("#e-prov", v).onchange = function () { e.proveedor_id = this.value };
      $("#e-nprov", v).onclick = function () { formProveedor(null, function (p) { e.proveedor_id = p.id; render() }) };
      $("#e-esc", v).onclick = escanearEntrada;
      $("#e-man", v).onclick = elegirProducto;
      $("#e-foto", v).onclick = function () { ticketAbrir() };
      $("#e-xml", v).onchange = function () { if (this.files[0]) leerXML(this.files[0]) };
      if ($("#e-borrar", v)) $("#e-borrar", v).onclick = function () { M.confirmar("¿Empezar de nuevo?", "Se borra lo que llevas capturado (no lo guardado).", "Sí, borrar", true).then(function (ok) { if (ok) { entrada = null; render() } }) };
      if ($("#e-guardar", v)) $("#e-guardar", v).onclick = guardarEntrada;
      $$("[data-crear]", v).forEach(function (b) { b.onclick = function () { var i = +b.dataset.crear, c = e.pendientes[i]; formProducto(null, { codigo: c.codigo, nombre: c.descripcion, costo: c.costo, precio: precioSugerido(c.costo), unidad: unidadCFDI(c.unidad), alGuardar: function (p) { e.pendientes.splice(i, 1); agregarLinea(p, c.cantidad, c.costo); render() } }) } });
      if ($("#e-crear-todos", v)) $("#e-crear-todos", v).onclick = crearPendientes;
    });
  };
  function pintarLineas(el) {
    var e = entrada;
    if (!e.lineas.length) { el.innerHTML = '<div class="card empty"><div class="ic">' + ic("truck", 40, 1.5) + '</div><b>Aún no agregas productos</b>Escanea, sube la factura o búscalos.</div>'; return }
    var cad = M.tiene("caducidad"), rec = M.tiene("reclamoProveedor");
    el.innerHTML = '<div class="list">' + e.lineas.map(function (l, i) {
      var p = M.porId(l.id); if (!p) return "";
      return '<div class="li' + (i === e.ultimo ? " recien" : "") + '" style="flex-wrap:wrap;align-items:flex-end" data-i="' + i + '"><div class="t" style="flex-basis:100%"><div class="row between"><b>' + esc(p.nombre) + '</b><button class="ibtn" data-quitar="' + i + '" aria-label="Quitar">✕</button></div><small>Tienes ' + M.cant(p.existencia, p.unidad) + "</small></div>" +
        '<label class="f grow" style="margin:0"><span>Cantidad (' + M.unidad(p.unidad).c + ')</span><input class="inp" inputmode="decimal" data-k="cantidad" value="' + l.cantidad + '"></label>' +
        '<label class="f grow" style="margin:0"><span>Costo c/u</span><input class="inp" inputmode="decimal" data-k="costo" value="' + (l.costo || "") + '" placeholder="$0.00"></label>' +
        (cad && p.maneja_caducidad ? '<label class="f" style="margin:0;flex:1 1 100%"><span>Fecha de caducidad</span><input class="inp" type="date" data-k="caducidad" value="' + esc(l.caducidad) + '"></label>' +
          (rec ? '<label class="check" style="flex-basis:100%;padding:4px 0 0"><input type="checkbox" data-k="cambio"' + (l.cambio ? " checked" : "") + '><span class="small">El proveedor me lo cambia si se vence</span></label>' : "") +
          '<button type="button" class="btn ghost sm" style="flex-basis:100%" data-otra="' + i + '">＋ Parte de estos trae otra fecha de caducidad</button>' : "") + "</div>";
    }).join("") + "</div>";
    el.oninput = el.onchange = function (ev) {
      var k = ev.target.dataset.k; if (!k) return; var i = +ev.target.closest("[data-i]").dataset.i, l = e.lineas[i];
      l[k] = k === "cambio" ? ev.target.checked : k === "caducidad" ? ev.target.value : M.num(ev.target.value);
      if (ev.type === "change" && (k === "cantidad" || k === "costo")) {
        var tot = e.lineas.reduce(function (s, x) { return s + x.cantidad * x.costo }, 0), b = $(".card .total b"); if (b) b.textContent = money(tot);
      }
    };
    el.onclick = function (ev) {
      var b = ev.target.closest("[data-quitar]"); if (b) { e.lineas.splice(+b.dataset.quitar, 1); e.ultimo = -1; render(); return }
      var o = ev.target.closest("[data-otra]"); if (!o) return;
      var i = +o.dataset.otra, l = e.lineas[i], mueve = l.cantidad > 1 ? 1 : 0;   // separa 1 pieza a un renglón nuevo para otra fecha
      l.cantidad = M.r3(l.cantidad - mueve);
      e.lineas.splice(i + 1, 0, { id: l.id, cantidad: mueve || 1, costo: l.costo, caducidad: "", cambio: l.cambio });
      if (!mueve) e.lineas.splice(i, 1);
      e.ultimo = mueve ? i + 1 : i; render();
    };
    var r = el.querySelector(".li.recien"); if (r && r.scrollIntoView) r.scrollIntoView({ block: "nearest" });
  }
  function escanearEntrada() {
    M.escanear(function (c) {
      var p = M.porCodigo(c);
      if (p) avisoLinea(p, agregarLinea(p));
      else { M.cerrarHoja(); altaPorCodigo(c, function (np) { agregarLinea(np); render(); setTimeout(escanearEntrada, 300) }) }
    }, { continuo: true, titulo: "Escanea lo que recibes", alCerrar: function () { render() } });
  }
  function elegirProducto() {
    var h = M.hoja('<h2>Agregar producto</h2><div class="search"><span class="lupa">' + ic("search", 18) + '</span><input class="inp" id="ep-q" placeholder="Busca por nombre o código" autofocus></div><div class="list mt" id="ep-l"></div><button class="btn ghost block mt" id="ep-n">＋ Producto nuevo</button>');
    function pintar() {
      var l = buscar(M.productos, $("#ep-q", h).value).slice(0, 30);
      $("#ep-l", h).innerHTML = l.map(function (p) { return '<button class="li" data-p="' + p.id + '">' + thumb(p) + '<span class="t"><b>' + esc(p.nombre) + "</b><small>Tienes " + M.cant(p.existencia, p.unidad) + "</small></span>＋</button>" }).join("") || '<div class="empty">Sin resultados</div>';
    }
    $("#ep-q", h).oninput = pintar; pintar();
    $("#ep-l", h).onclick = function (e) { var b = e.target.closest("[data-p]"); if (b) { agregarLinea(M.porId(b.dataset.p)); M.cerrarHoja(); render() } };
    $("#ep-n", h).onclick = function () { formProducto(null, { alGuardar: function (p) { agregarLinea(p); render() } }) };
  }
  function precioSugerido(costo) { var p = costo * 1.3; return p < 20 ? Math.ceil(p * 2) / 2 : Math.ceil(p) }
  function unidadCFDI(u) {
    u = (u || "").toUpperCase();
    var m = { H87: "pza", PZA: "pza", PIEZA: "pza", EA: "pza", KGM: "kg", KG: "kg", KILO: "kg", LTR: "l", LITRO: "l", MTR: "m", METRO: "m", XBX: "caja", CAJA: "caja", XPK: "paquete", PAQUETE: "paquete" };
    var r = m[u] || m[u.split(" ")[0]] || "pza"; return M.unidadesNegocio().indexOf(r) >= 0 ? r : M.unidadesNegocio()[0];
  }
  function leerXML(file) {
    var rd = new FileReader();
    rd.onload = function () {
      var f;
      try { f = M.leerCFDI(rd.result) } catch (er) { return M.error(er) }
      if (!f.conceptos.length) return M.toast("La factura no trae productos", "bad");
      var yaEsta = f.uuid ? M.sb.from("mos_compras").select("creado").eq("negocio_id", M.negocio.id).eq("uuid_cfdi", f.uuid).maybeSingle() : Promise.resolve({});
      yaEsta.then(function (q) {
        if (q && q.data) return M.toast("Esa factura ya la registraste el " + M.fecha(q.data.creado) + ".", "bad");
        usarFactura(f);
      });
    };
    rd.readAsText(file);
  }
  function usarFactura(f) {
    (function () {
      nuevaEntrada(); var e = entrada; e.origen = "xml"; e.uuid_cfdi = f.uuid;
      // proveedor por RFC o nombre; si no existe se crea
      var prov = proveedores.filter(function (p) { return (f.rfc && p.rfc && p.rfc.toUpperCase() === f.rfc.toUpperCase()) || p.nombre.toLowerCase() === f.emisor.toLowerCase() })[0];
      var listo = prov ? Promise.resolve(prov) : M.sb.from("mos_proveedores").insert({ negocio_id: M.negocio.id, nombre: f.emisor || "Proveedor", rfc: f.rfc }).select().single().then(function (r) { if (r.error) throw r.error; proveedores.push(r.data); return r.data });
      listo.then(function (p) {
        e.proveedor_id = p.id; var ok = 0;
        f.conceptos.forEach(function (c) {
          var prod = (c.codigo && M.porCodigo(c.codigo)) || M.productos.filter(function (x) { return x.nombre.toLowerCase() === c.descripcion.toLowerCase() })[0];
          if (prod) { e.lineas.push({ id: prod.id, cantidad: c.cantidad, costo: c.costo, caducidad: "", cambio: false }); ok++ } else e.pendientes.push(c);
        });
        M.toast("Factura de " + p.nombre + ": " + f.conceptos.length + " productos (" + ok + " ya los tenías)", "ok");
        render();
      }).catch(M.error);
    })();
  }
  function crearPendientes() {
    var e = entrada, filas = e.pendientes.map(function (c) {
      return { negocio_id: M.negocio.id, nombre: c.descripcion, codigo: c.codigo && !M.porCodigo(c.codigo) ? c.codigo : null, costo: c.costo, precio: precioSugerido(c.costo), unidad: unidadCFDI(c.unidad), categoria: "General", minimo: M.giro.alertas.minimo };
    });
    var b = $("#e-crear-todos"); b.disabled = true;
    M.sb.from("mos_productos").insert(filas).select().then(function (r) {
      if (r.error) { b.disabled = false; return M.error(r.error) }
      r.data.forEach(function (p, i) { M.productos.push(p); agregarLinea(p, e.pendientes[i].cantidad, e.pendientes[i].costo) });
      M.productos.sort(function (a, b) { return a.nombre.localeCompare(b.nombre) });
      e.pendientes = []; M.toast(r.data.length + " productos dados de alta ✓", "ok"); render();
    });
  }
  function guardarEntrada() {
    var e = entrada;
    var faltaCad = e.lineas.filter(function (l) { var p = M.porId(l.id); return M.tiene("caducidad") && p && p.maneja_caducidad && !l.caducidad });
    if (e.lineas.some(function (l) { return !(l.cantidad > 0) })) return M.toast("Revisa las cantidades", "bad");
    (faltaCad.length ? M.confirmar("Faltan fechas de caducidad", (faltaCad.length === 1 ? "1 producto que caduca no tiene fecha." : faltaCad.length + " productos que caducan no tienen fecha.") + " Sin fecha no te podremos avisar. ¿Guardar así?", "Guardar así") : Promise.resolve(true)).then(function (ok) {
      if (!ok) return;
      var b = $("#e-guardar"); b.disabled = true;
      M.sb.rpc("mos_entrada", { p: { negocio_id: M.negocio.id, proveedor_id: e.proveedor_id, origen: e.origen, uuid_cfdi: e.uuid_cfdi,
        items: e.lineas.map(function (l) { return { producto_id: l.id, cantidad: l.cantidad, costo: l.costo, caducidad: l.caducidad, cambio: l.cambio } }) } }).then(function (r) {
        if (r.error) { b.disabled = false; return M.error(r.error) }
        var n = e.lineas.length; entrada = null;
        return Promise.all([M.cargarProductos(), cargarLotes()]).then(function () { M.toast("Entrada guardada: " + n + " productos ✓", "ok"); location.hash = "#/inicio" });
      });
    });
  }

  // =====================================================================
  // ALERTAS
  // =====================================================================
  VISTAS.alertas = function (v) {
    var a = alertas();
    v.innerHTML = '<div class="pagehead"><h1>Alertas</h1><div class="row">' + ("Notification" in window && Notification.permission !== "granted" ? '<button class="btn alt sm" id="a-not">' + ic("bell", 18) + ' Avisarme en el celular</button>' : "") +
      (a.bajo.length + a.agotados.length ? '<button class="btn sm" id="a-ped">' + ic("sticky-note", 18) + ' Armar pedido</button>' : "") + "</div></div><div id='a-l'></div>";
    pintarListaAlertas($("#a-l", v), a);
    if ($("#a-not", v)) $("#a-not", v).onclick = function () { Notification.requestPermission().then(function (p) { if (p === "granted") { localStorage.removeItem("mostrador-aviso-" + M.negocio.id); avisarAlertas(); M.toast("Listo, te avisaremos ✓", "ok"); render() } }) };
    if ($("#a-ped", v)) $("#a-ped", v).onclick = function () { armarPedido(a.agotados.concat(a.bajo)) };
  };
  function pintarListaAlertas(el, a, max) {
    var secs = [];
    function sec(titulo, ayuda, items, fila) { if (items.length) secs.push({ t: titulo, a: ayuda, items: items, fila: fila }) }
    sec("Pídele el cambio a tu proveedor", "Productos que el proveedor te cambia: están por vencer o ya vencieron.", a.cambios, filaLote);
    sec("Ya vencieron", "Sácalos del anaquel para no venderlos.", a.vencidos, filaLote);
    sec("Vencen pronto", "Véndelos primero o ponlos en oferta.", a.pronto, filaLote);
    sec("Agotados", "Ya no tienes en existencia.", a.agotados, filaProd);
    sec("Se están acabando", "Llegaron a tu mínimo.", a.bajo, filaProd);
    if (!secs.length) { el.innerHTML = '<div class="card empty"><div class="ic">' + ic("circle-check", 40, 1.5) + '</div><b>Todo en orden</b>No hay productos por acabarse ni por vencer.</div>'; return }
    var n = 0;
    el.innerHTML = secs.map(function (s) {
      if (max && n >= max) return "";
      var it = max ? s.items.slice(0, max - n) : s.items; n += it.length;
      var esLote = s.fila === filaLote && puedeInventario() && !max;
      return (max ? "" : '<div class="sec"><div><h2>' + esc(s.t) + ' <span class="muted" style="font-weight:400">' + s.items.length + '</span></h2><p class="muted small" style="margin:0">' + esc(s.a) + "</p></div>" +
        (esLote && s.items.length > 1 ? '<button class="btn ghost sm" data-todos="' + s.items.map(function (x) { return x.l.id }).join(",") + '">Seleccionar todos</button>' : "") + "</div>") +
        '<div class="list' + (max ? "" : "") + '" style="' + (max ? "margin-bottom:8px" : "") + '">' + it.map(function (x) { return s.fila(x, s.t) }).join("") + "</div>";
    }).join("");
    if (!max) pintarSelLotes();
    el.onchange = function (e) {
      var c = e.target.closest("[data-sel]"); if (!c) return;
      if (c.checked) selLotes[c.dataset.sel] = true; else delete selLotes[c.dataset.sel];
      pintarSelLotes();
    };
    el.onclick = function (e) {
      if (e.target.closest("[data-sel]") || e.target.closest("label.selchk")) return;
      var todos = e.target.closest("[data-todos]");
      if (todos) { var ids = todos.dataset.todos.split(","), ya = ids.every(function (i) { return selLotes[i] }); ids.forEach(function (i) { if (ya) delete selLotes[i]; else selLotes[i] = true }); render(); return }
      var b = e.target.closest("[data-acc]"); if (!b) { var r = e.target.closest("[data-pid]"); if (r) detalleProducto(M.porId(r.dataset.pid)); return }
      e.stopPropagation();
      var acc = b.dataset.acc, l = lotes.filter(function (x) { return x.id === b.dataset.l })[0];
      if (acc === "wa") return pedirCambio(l);
      if (acc === "cambiado") return cambioProveedor([l]);
      var p = M.porId(l.producto_id);
      var txt = acc === "cambiado" ? ["¿El proveedor ya te lo cambió?", "Sacamos " + M.cant(l.cantidad, p.unidad) + " vencidos de " + p.nombre + ". Lo nuevo dalo de entrada normalmente.", "Sí, ya me lo cambió"]
        : ["¿Ya lo sacaste?", "Se descuentan " + M.cant(l.cantidad, p.unidad) + " de " + p.nombre + " como merma.", "Sí, ya lo saqué"];
      M.confirmar(txt[0], txt[1], txt[2]).then(function (ok) {
        if (!ok) return;
        M.sb.rpc("mos_resolver_lote", { p_lote: l.id, p_accion: acc }).then(function (r) {
          if (r.error) return M.error(r.error);
          Promise.all([M.cargarProductos(), cargarLotes()]).then(function () { M.toast("Listo ✓", "ok"); render() });
        });
      });
    };
  }
  function filaLote(x, sec) {
    var acciones = puedeInventario() ? (x.l.cambio_proveedor === "pendiente"
      ? '<button class="btn sm alt" data-acc="wa" data-l="' + x.l.id + '">' + ic("smartphone", 16) + ' Pedir cambio</button><button class="btn sm" data-acc="cambiado" data-l="' + x.l.id + '">Ya me lo cambió</button>'
      : x.d < 0 ? '<button class="btn sm" data-acc="merma" data-l="' + x.l.id + '">Ya lo saqué</button>' : "") : "";
    var chk = puedeInventario() && ruta() === "alertas" ? '<label class="selchk" aria-label="Seleccionar ' + esc(x.p.nombre) + '"><input type="checkbox" data-sel="' + x.l.id + '"' + (selLotes[x.l.id] ? " checked" : "") + "></label>" : "";
    return '<div class="li' + (selLotes[x.l.id] ? " sel" : "") + '" data-pid="' + x.p.id + '" style="cursor:pointer;flex-wrap:wrap">' + chk + thumb(x.p) + '<span class="t"><b>' + esc(x.p.nombre) + "</b><small>" + M.cant(x.l.cantidad, x.p.unidad) + " · caduca el " + M.fecha(x.l.caducidad) + '</small><span style="display:block;margin-top:4px">' + badgeCad(x.d) + "</span></span>" +
      (acciones ? '<span class="row" style="flex-basis:100%;justify-content:flex-end;gap:6px">' + acciones + "</span>" : "") + "</div>";
  }
  // ---------- Operaciones en lote sobre caducidades ----------
  var selLotes = {};
  function lotesSel() { return lotes.filter(function (l) { return selLotes[l.id] && l.cantidad > 0 && M.porId(l.producto_id) }) }
  function pintarSelLotes() {
    var bar = $("#selbar"); if (bar) bar.parentNode.removeChild(bar);
    var L = lotesSel(); if (!L.length || ruta() !== "alertas") return;
    var hayPend = L.some(function (l) { return l.cambio_proveedor === "pendiente" });
    bar = document.createElement("div"); bar.className = "selbar"; bar.id = "selbar";
    bar.innerHTML = '<span class="grow"><b>' + L.length + (L.length === 1 ? " seleccionado" : " seleccionados") + "</b></span>" +
      '<button class="btn sm ghost" data-sb="wa">' + ic("smartphone", 16) + ' <span class="solo-amplio">Pedir cambio</span></button>' +
      '<button class="btn sm alt" data-sb="cambio">' + ic("refresh-cw", 16) + " Me los cambió" + (hayPend ? "" : "") + "</button>" +
      '<button class="btn sm" data-sb="merma">' + ic("trash-2", 16) + " Sacar</button>" +
      '<button class="ibtn" data-sb="x" aria-label="Quitar selección">✕</button>';
    document.body.appendChild(bar);
    bar.onclick = function (e) {
      var b = e.target.closest("[data-sb]"); if (!b) return;
      var a = b.dataset.sb, Ls = lotesSel();
      if (a === "x") { selLotes = {}; render(); return }
      if (a === "wa") return pedirCambioVarios(Ls);
      if (a === "cambio") return cambioProveedor(Ls);
      if (a === "merma") mermarVarios(Ls);
    };
  }
  function trasLote(msg) { selLotes = {}; return Promise.all([M.cargarProductos(), cargarLotes()]).then(function () { M.toast(msg, "ok"); render() }) }
  function mermarVarios(L) {
    var piezas = L.map(function (l) { var p = M.porId(l.producto_id); return "• " + M.cant(l.cantidad, p.unidad) + " de " + p.nombre }).join("\n");
    M.confirmar("¿Sacar " + L.length + (L.length === 1 ? " lote" : " lotes") + " como merma?", "Se descuentan de tu inventario:\n" + piezas, "Sí, sacarlos", true).then(function (ok) {
      if (!ok) return;
      M.sb.rpc("mos_mermar_lotes", { ids: L.map(function (l) { return l.id }), nota: "Merma por caducidad" }).then(function (r) {
        if (r.error) return M.error(r.error); trasLote(r.data + (r.data === 1 ? " lote sacado ✓" : " lotes sacados ✓"));
      });
    });
  }
  // El proveedor cambió producto vencido por nuevo: sale lo viejo y entra lo nuevo con su nueva fecha.
  function cambioProveedor(L) {
    if (!L.length) return;
    var h = M.hoja('<h2>' + ic("refresh-cw", 22) + " Cambio del proveedor</h2>" +
      '<p class="body small">Sale lo vencido y entra lo nuevo que te dio el proveedor. Revisa cuántos te dio y su nueva fecha de caducidad.</p>' +
      (L.length > 1 ? '<div class="card" style="padding:12px"><div class="row wrap" style="align-items:flex-end"><label class="f grow" style="margin:0;min-width:160px"><span>Misma fecha para todos</span><input class="inp" type="date" id="cp-todos"></label>' +
        '<button class="btn alt" id="cp-aplicar">Poner a todos</button></div></div>' : "") +
      '<div id="cp-l" class="mt">' + L.map(function (l) {
        var p = M.porId(l.producto_id);
        return '<div class="card" style="padding:12px;margin-bottom:10px" data-l="' + l.id + '"><div class="row">' + thumb(p) + '<div class="grow"><b>' + esc(p.nombre) + '</b><br><small class="muted">Sale: ' + M.cant(l.cantidad, p.unidad) + " que caducaban el " + M.fecha(l.caducidad) + "</small></div></div>" +
          '<div class="grid2 mt" style="margin-top:8px"><label class="f" style="margin:0"><span>Te dieron (' + M.unidad(p.unidad).c + ')</span><input class="inp" data-k="cant" inputmode="decimal" value="' + M.r3(l.cantidad) + '"></label>' +
          '<label class="f" style="margin:0"><span>Nueva caducidad</span><input class="inp" type="date" data-k="cad"></label></div></div>';
      }).join("") + '</div><div class="acts"><button class="btn ghost" data-cerrar>Cancelar</button><button class="btn" id="cp-ok">' + ic("badge-check", 17) + " Guardar " + (L.length === 1 ? "cambio" : L.length + " cambios") + "</button></div>", { ancha: true });
    if ($("#cp-aplicar", h)) $("#cp-aplicar", h).onclick = function () { var d = $("#cp-todos", h).value; if (!d) return M.toast("Elige la fecha", "bad"); $$('[data-k="cad"]', h).forEach(function (x) { x.value = d }) };
    $("#cp-ok", h).onclick = function () {
      var items = $$("#cp-l [data-l]", h).map(function (c) { return { lote_id: c.dataset.l, cantidad_nueva: M.num($('[data-k="cant"]', c).value), caducidad_nueva: $('[data-k="cad"]', c).value } });
      var sinFecha = items.filter(function (i) { return i.cantidad_nueva > 0 && !i.caducidad_nueva }).length, b = this;
      (sinFecha ? M.confirmar("Faltan fechas", sinFecha + (sinFecha === 1 ? " producto no tiene" : " productos no tienen") + " nueva fecha de caducidad. Sin fecha no te podremos avisar cuando se venzan. ¿Guardar así?", "Guardar así") : Promise.resolve(true)).then(function (ok) {
        if (!ok) return; b.disabled = true;
        M.sb.rpc("mos_cambio_proveedor", { p: { items: items } }).then(function (r) {
          if (r.error) { b.disabled = false; return M.error(r.error) }
          M.cerrarHoja(); trasLote((r.data === 1 ? "Cambio guardado" : r.data + " cambios guardados") + ": salió lo vencido y entró lo nuevo ✓");
        });
      });
    };
  }
  // Un solo mensaje por proveedor con todos los productos a cambiar
  function pedirCambioVarios(L) {
    cargarProveedores().then(function () {
      var grupos = {};
      L.forEach(function (l) { var k = l.proveedor_id || "sin"; (grupos[k] = grupos[k] || []).push(l) });
      function mensaje(ls, prov) {
        return "Hola" + (prov ? " " + prov.nombre : "") + ", soy de " + M.negocio.nombre + ". ¿Me pueden cambiar en su próxima visita estos productos?\n" +
          ls.map(function (l) { var p = M.porId(l.producto_id); return "• " + M.cant(l.cantidad, p.unidad) + " de " + p.nombre + " (" + (M.diasHasta(l.caducidad) < 0 ? "venció" : "vence") + " el " + M.fecha(l.caducidad) + ")" }).join("\n") + "\nGracias.";
      }
      var ks = Object.keys(grupos);
      var h = M.hoja('<h2>' + ic("smartphone", 22) + " Pedir cambio</h2><p class=\"body small\">Un mensaje por proveedor con todo lo que te debe cambiar.</p><div class=\"list\">" + ks.map(function (k) {
        var prov = proveedores.filter(function (x) { return x.id === k })[0], ls = grupos[k];
        var url = prov && prov.telefono ? M.wa(prov.telefono, mensaje(ls, prov)) : "https://wa.me/?text=" + encodeURIComponent(mensaje(ls, prov));
        return '<a class="li" target="_blank" rel="noopener" href="' + url + '"><span class="thumb">' + ic("handshake", 20) + '</span><span class="t"><b>' + esc(prov ? prov.nombre : "Sin proveedor") + "</b><small>" + ls.length + (ls.length === 1 ? " producto" : " productos") + (prov && !prov.telefono ? " · sin WhatsApp guardado" : "") + "</small></span>" + ic("chevron-right", 18) + "</a>";
      }).join("") + "</div>");
    });
  }
  function filaProd(p) {
    return '<div class="li" data-pid="' + p.id + '" style="cursor:pointer">' + thumb(p) + '<span class="t"><b>' + esc(p.nombre) + "</b><small>Mínimo " + M.cant(p.minimo, p.unidad) + "</small></span>" + estadoStock(p) + "</div>";
  }
  function pedirCambio(l) {
    var p = M.porId(l.producto_id);
    cargarProveedores().then(function () {
      var prov = proveedores.filter(function (x) { return x.id === l.proveedor_id })[0];
      var txt = "Hola" + (prov ? " " + prov.nombre : "") + ", soy de " + M.negocio.nombre + ". Tengo " + M.cant(l.cantidad, p.unidad) + " de " + p.nombre + " que " + (M.diasHasta(l.caducidad) < 0 ? "ya venció" : "vence") + " el " + M.fecha(l.caducidad) + ". ¿Me lo pueden cambiar en su próxima visita? Gracias.";
      if (prov && prov.telefono) window.open(M.wa(prov.telefono, txt), "_blank");
      else window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank");
    });
  }
  function armarPedido(lista) {
    cargarProveedores().then(function () {
      var h = M.hoja('<h2>Armar pedido</h2><p class="muted small">Te sugerimos pedir lo suficiente para llegar al doble de tu mínimo. Ajusta lo que quieras.</p><div class="list" id="ap-l">' + lista.map(function (p) {
        var sug = Math.max(1, Math.ceil(Math.max(p.minimo * 2, 1) - Math.max(p.existencia, 0)));
        return '<label class="li"><input type="checkbox" checked data-id="' + p.id + '" style="width:22px;height:22px;accent-color:var(--primary)"><span class="t"><b>' + esc(p.nombre) + "</b><small>Tienes " + M.cant(p.existencia, p.unidad) + '</small></span><input class="inp" style="width:90px" inputmode="decimal" value="' + sug + '" data-q="' + p.id + '"></label>';
      }).join("") + '</div><label class="f mt"><span>Mandar a</span><select class="inp" id="ap-p"><option value="">Elegir en WhatsApp</option>' + proveedores.map(function (p) { return '<option value="' + p.id + '">' + esc(p.nombre) + (p.telefono ? "" : " (sin teléfono)") + "</option>" }).join("") + '</select></label><button class="btn block lg" id="ap-ok">' + ic("smartphone", 18) + ' Enviar pedido por WhatsApp</button>', { ancha: true });
      $("#ap-ok", h).onclick = function () {
        var items = $$("[data-id]", h).filter(function (c) { return c.checked }).map(function (c) { var p = M.porId(c.dataset.id); return "• " + M.cant(M.num($('[data-q="' + p.id + '"]', h).value), p.unidad) + " de " + p.nombre });
        if (!items.length) return M.toast("Elige al menos un producto", "bad");
        var prov = proveedores.filter(function (x) { return x.id === $("#ap-p", h).value })[0];
        var txt = "Hola" + (prov ? " " + prov.nombre : "") + ", soy de " + M.negocio.nombre + ". Quiero hacer un pedido:\n" + items.join("\n") + "\n\nGracias.";
        window.open(prov && prov.telefono ? M.wa(prov.telefono, txt) : "https://wa.me/?text=" + encodeURIComponent(txt), "_blank");
      };
    });
  }

  // =====================================================================
  // VENTAS (historial)
  // =====================================================================
  var periodo = "hoy";
  VISTAS.ventas = function (v) {
    v.innerHTML = '<div class="pagehead"><h1>Ventas</h1><div class="chips" id="vs-p">' + [["hoy", "Hoy"], ["7", "7 días"], ["30", "30 días"]].map(function (p) { return '<button class="chip' + (periodo === p[0] ? " on" : "") + '" data-p="' + p[0] + '">' + p[1] + "</button>" }).join("") + '</div></div><div id="vs-c"><div class="spin"></div></div>';
    $("#vs-p", v).onclick = function (e) { var b = e.target.closest(".chip"); if (b) { periodo = b.dataset.p; render() } };
    var desde = periodo === "hoy" ? M.inicioDia() : new Date(M.inicioDia().getTime() - (+periodo - 1) * 864e5);
    M.sb.from("mos_ventas").select("*").eq("negocio_id", M.negocio.id).gte("creado", desde.toISOString()).order("creado", { ascending: false }).limit(2000).then(function (r) {
      if (r.error) throw r.error;
      if (!$("#vs-c", v)) return;
      var vs = r.data || [], val = vs.filter(function (x) { return !x.cancelada }), pend = M.cola().map(function (x) { x._pend = true; return x });
      var tot = 0, gan = 0, top = {};
      val.concat(pend).forEach(function (x) { x.items.forEach(function (it) {
        tot += it.cantidad * it.precio; gan += it.cantidad * (it.precio - (it.costo || 0));
        top[it.producto_id] = top[it.producto_id] || { n: it.nombre, c: 0, i: 0, u: it.unidad }; top[it.producto_id].c += it.cantidad; top[it.producto_id].i += it.cantidad * it.precio;
      }) });
      var nv = val.length + pend.length, tops = Object.keys(top).map(function (k) { return top[k] }).sort(function (a, b) { return b.i - a.i }).slice(0, 5);
      var pagos = {}; val.forEach(function (x) { pagos[x.pago] = (pagos[x.pago] || 0) + Number(x.total) });
      $("#vs-c", v).innerHTML = '<div class="kpis"><div class="kpi dark"><span class="muted small">Vendiste</span><b>' + money(tot) + '</b></div><div class="kpi"><span class="muted small">Ventas</span><b>' + nv + '</b></div><div class="kpi"><span class="muted small">Ticket promedio</span><b>' + money(nv ? tot / nv : 0) + "</b></div>" +
        '<div class="kpi"><span class="muted small">Ganancia estimada</span><b>' + (esDueno() ? money(gan) : "—") + "</b></div></div>" +
        (Object.keys(pagos).length > 1 ? '<p class="muted small mt">' + Object.keys(pagos).map(function (k) { return esc(k) + ": " + money(pagos[k]) }).join(" · ") + "</p>" : "") +
        (tops.length ? '<div class="sec"><h2>Lo que más vendiste</h2></div><div class="list">' + tops.map(function (t, i) { return '<div class="li"><span class="thumb">' + (i + 1) + '</span><span class="t"><b>' + esc(t.n) + "</b><small>" + M.cant(t.c, t.u) + "</small></span><b>" + money(t.i) + "</b></div>" }).join("") + "</div>" : "") +
        '<div class="sec"><h2>Detalle</h2></div>' + (pend.length + vs.length ? '<div class="list">' + pend.concat(vs).map(filaVenta).join("") + "</div>" : '<div class="card empty"><b>Sin ventas en este periodo</b></div>');
      var todas = pend.concat(vs);
      $$("#vs-c [data-v]", v).forEach(function (b) { b.onclick = function () { verVenta(todas.filter(function (x) { return x.id === b.dataset.v })[0]) } });
    }).catch(function (e) { if ($("#vs-c", v)) $("#vs-c", v).innerHTML = '<div class="card empty"><b>Sin conexión</b>Las ventas se ven cuando vuelva el internet.</div>'; console.error(e) });
  };

  // ================= CAJA Y CORTE =================
  // Abrir caja con el fondo, anotar gastos / retiros / entradas de dinero y hacer el corte contando el efectivo.
  var TIPO_MOV = { gasto: ["Gasto", "Pagaste algo con dinero de la caja"], retiro: ["Retiro", "Sacaste dinero de la caja"], ingreso: ["Meter dinero", "Metiste cambio o dinero a la caja"] };
  var DENOM = [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5];
  function cajaAbierta() {
    return M.sb.from("mos_cajas").select("*").eq("negocio_id", M.negocio.id).is("cerrada", null).maybeSingle().then(function (r) { if (r.error) throw r.error; return r.data });
  }
  function cajaResumen(id) { return M.sb.rpc("mos_caja_resumen", { c: id }).then(function (r) { if (r.error) throw r.error; return r.data }) }
  function filaResumen(t, v, cls, sub) { return '<div class="cj-f' + (cls ? " " + cls : "") + '"><span>' + t + (sub ? '<small>' + sub + "</small>" : "") + "</span><b>" + v + "</b></div>" }
  function cuadroCorte(r) {
    return '<div class="cj-cuadro">' +
      filaResumen("Fondo inicial", money(r.fondo)) +
      filaResumen("＋ Ventas en efectivo", money(r.efectivo), "", r.n_ventas + (r.n_ventas === 1 ? " venta" : " ventas") + " en total") +
      (r.ingresos ? filaResumen("＋ Dinero que metiste", money(r.ingresos)) : "") +
      filaResumen("− Gastos", money(r.gastos), r.gastos ? "neg" : "") +
      (r.retiros ? filaResumen("− Retiros", money(r.retiros), "neg") : "") +
      filaResumen("Debe haber en caja", money(r.esperado), "tot") + "</div>";
  }
  function otrosPagos(r) {
    var l = [["tarjeta", "Tarjeta"], ["transferencia", "Transferencia"], ["fiado", "Fiado"]].filter(function (x) { return Number(r[x[0]]) > 0 });
    return '<div class="kpis cj-kpis"><div class="kpi dark"><span class="muted small">Vendiste en el turno</span><b>' + money(r.total_ventas) + '</b><span class="muted xs">' + r.n_ventas + " ventas</span></div>" +
      '<div class="kpi"><span class="muted small">En efectivo</span><b>' + money(r.efectivo) + "</b></div>" +
      l.map(function (x) { return '<div class="kpi"><span class="muted small">' + x[1] + "</span><b>" + money(r[x[0]]) + '</b><span class="muted xs">no entra a la caja</span></div>' }).join("") +
      (r.n_canceladas ? '<div class="kpi"><span class="muted small">Canceladas</span><b>' + r.n_canceladas + '</b><span class="muted xs">' + money(r.canceladas) + "</span></div>" : "") + "</div>";
  }
  VISTAS.caja = function (v) {
    cargando(v);
    cajaAbierta().then(function (k) {
      if (ruta() !== "caja") return;
      if (!k) return cajaCerradaVista(v);
      return Promise.all([cajaResumen(k.id), M.sb.from("mos_caja_movs").select("*").eq("caja_id", k.id).order("creado", { ascending: false })]).then(function (x) {
        if (ruta() !== "caja") return;
        var r = x[0], movs = (x[1].data || []);
        v.innerHTML = '<div class="pagehead"><div><p class="muted small" style="margin:0">Caja abierta desde ' + esc(M.fechaHora(k.abierta)) + '</p><h1>Caja y corte</h1></div>' +
          '<div class="row"><button class="btn lg" id="cj-corte">' + ic("banknote", 20) + " Hacer corte</button></div></div>" +
          '<div class="cj-grid"><div class="card cj-main"><h2>¿Cuánto debe haber?</h2>' + cuadroCorte(r) + "</div>" +
          '<div class="card"><h2>Anotar en la caja</h2><p class="muted small" style="margin-top:-6px">Todo lo que entra o sale de la caja que no es una venta.</p><div class="cj-acc">' +
          '<button class="btn alt block" data-mov="gasto">' + ic("minus", 18) + " Gasto</button>" +
          '<button class="btn alt block" data-mov="retiro">' + ic("wallet", 18) + " Retiro</button>" +
          '<button class="btn alt block" data-mov="ingreso">' + ic("plus", 18) + " Meter dinero</button></div></div></div>" +
          '<div class="sec"><h2>Ventas del turno</h2><a href="#/ventas" class="small">Ver ventas →</a></div>' + otrosPagos(r) +
          '<div class="sec"><h2>Gastos y movimientos</h2><span class="muted small">' + movs.length + "</span></div>" +
          (movs.length ? '<div class="list">' + movs.map(function (m) {
            var neg = m.tipo !== "ingreso";
            return '<div class="li"><span class="thumb">' + ic(m.tipo === "ingreso" ? "plus" : m.tipo === "retiro" ? "wallet" : "minus", 18) + '</span><span class="t"><b>' + esc(m.concepto) + "</b><small>" + TIPO_MOV[m.tipo][0] + " · " + M.hora(m.creado) + '</small></span><b class="' + (neg ? "neg" : "pos") + '">' + (neg ? "−" : "+") + money(m.monto) + "</b>" +
              (puedeInventario() ? '<button class="ibtn" data-borrar="' + m.id + '" aria-label="Borrar">✕</button>' : "") + "</div>";
          }).join("") + "</div>" : '<div class="card empty"><b>Sin gastos anotados</b>Si pagas algo con dinero de la caja (garrafón, bolsas, luz…) anótalo aquí para que el corte cuadre.</div>') +
          '<div class="sec"><h2>Cortes anteriores</h2></div><div id="cj-hist"></div>';
        $$("[data-mov]", v).forEach(function (b) { b.onclick = function () { formMovCaja(k, b.dataset.mov) } });
        $$("[data-borrar]", v).forEach(function (b) { b.onclick = function () {
          M.confirmar("¿Borrar este movimiento?", "Se quita del corte.", "Sí, borrar", true).then(function (ok) {
            if (ok) M.sb.rpc("mos_caja_borrar_mov", { m: b.dataset.borrar }).then(function (q) { if (q.error) return M.error(q.error); render() });
          });
        } });
        $("#cj-corte", v).onclick = function () { formCorte(k, r) };
        historialCortes($("#cj-hist", v), k.id);
      });
    }).catch(function (e) { v.innerHTML = '<div class="card empty"><b>Sin conexión</b>La caja se ve cuando vuelva el internet.</div>'; console.error(e) });
  };
  function cajaCerradaVista(v) {
    v.innerHTML = '<div class="pagehead"><h1>Caja y corte</h1></div>' +
      '<div class="card cj-abrir"><div class="cj-abrir-ic">' + ic("wallet", 34, 1.6) + '</div><h2>Abre la caja para empezar el día</h2>' +
      '<p class="body">Escribe con cuánto dinero empiezas (el cambio que dejas en la caja). Al final del día haces el corte y te decimos si sobra o falta.</p>' +
      '<form id="cj-fa"><label class="f"><span>¿Con cuánto dinero empiezas?</span><input class="inp lg" name="fondo" inputmode="decimal" placeholder="$0.00" autofocus required></label>' +
      '<button class="btn block lg">Abrir caja</button></form></div>' +
      '<div class="sec"><h2>Cortes anteriores</h2></div><div id="cj-hist"></div>';
    $("#cj-fa", v).onsubmit = function (e) {
      e.preventDefault(); var b = $("button", this), f = M.num(this.fondo.value);
      if (!(f >= 0) || this.fondo.value.trim() === "") return M.toast("Escribe con cuánto dinero empiezas (puede ser 0)", "bad");
      b.disabled = true;
      M.sb.rpc("mos_caja_abrir", { n: M.negocio.id, fondo: f, nota: "" }).then(function (q) {
        b.disabled = false; if (q.error) return M.error(q.error);
        M.toast("Caja abierta con " + money(f), "ok"); render();
      });
    };
    historialCortes($("#cj-hist", v));
  }
  function historialCortes(el, sin) {
    var q = M.sb.from("mos_cajas").select("*").eq("negocio_id", M.negocio.id).not("cerrada", "is", null).order("abierta", { ascending: false }).limit(30);
    q.then(function (r) {
      if (!el.isConnected) return;
      var l = r.data || [];
      el.innerHTML = l.length ? '<div class="list">' + l.map(function (k) {
        var d = Number(k.diferencia || 0);
        return '<button class="li" data-k="' + k.id + '"><span class="thumb">' + ic("receipt", 18) + '</span><span class="t"><b>' + esc(M.fecha(k.abierta)) + "</b><small>" + M.hora(k.abierta) + " a " + M.hora(k.cerrada) + " · contaste " + money(k.contado) + "</small></span>" + badgeDif(d) + "</button>";
      }).join("") + "</div>" : '<div class="card empty"><b>Aún no hay cortes</b>Cuando cierres la caja, aquí queda cada corte.</div>';
      $$("[data-k]", el).forEach(function (b) { b.onclick = function () { verCorte(l.filter(function (k) { return k.id === b.dataset.k })[0]) } });
    });
  }
  function badgeDif(d) {
    return Math.abs(d) < 0.01 ? '<span class="badge ok">Cuadró</span>' : d > 0 ? '<span class="badge warn">Sobró ' + money(d) + "</span>" : '<span class="badge bad">Faltó ' + money(-d) + "</span>";
  }
  function formMovCaja(k, tipo) {
    var sug = tipo === "gasto" ? ["Garrafón de agua", "Bolsas", "Luz", "Gas", "Limpieza", "Pago a proveedor", "Comida"] : tipo === "retiro" ? ["Retiro del dueño", "Depósito al banco"] : ["Cambio", "Préstamo del dueño"];
    var h = M.hoja('<h2>' + TIPO_MOV[tipo][0] + '</h2><p class="muted" style="margin-top:-6px">' + TIPO_MOV[tipo][1] + '.</p><form id="cm-f">' +
      '<label class="f"><span>Cantidad</span><input class="inp lg" name="monto" inputmode="decimal" placeholder="$0.00" autofocus required></label>' +
      '<label class="f"><span>' + (tipo === "gasto" ? "¿En qué se gastó?" : "Nota") + '</span><input class="inp" name="concepto" maxlength="120" placeholder="' + esc(sug[0]) + '"></label>' +
      '<div class="chips" id="cm-s">' + sug.map(function (x) { return '<button type="button" class="chip">' + esc(x) + "</button>" }).join("") + "</div>" +
      '<button class="btn block lg mt">Guardar</button></form>');
    var f = $("#cm-f", h);
    $("#cm-s", h).onclick = function (e) { var c = e.target.closest(".chip"); if (c) { f.concepto.value = c.textContent; f.monto.focus() } };
    f.onsubmit = function (e) {
      e.preventDefault(); var m = M.num(f.monto.value), b = $("button.block", f);
      if (!(m > 0)) return M.toast("Escribe la cantidad", "bad");
      b.disabled = true;
      M.sb.rpc("mos_caja_mov", { c: k.id, tipo: tipo, monto: m, concepto: f.concepto.value }).then(function (q) {
        b.disabled = false; if (q.error) return M.error(q.error);
        M.cerrarHoja(); M.toast(TIPO_MOV[tipo][0] + " de " + money(m) + " anotado", "ok"); render();
      });
    };
  }
  function formCorte(k, r) {
    var cnt = {};
    var h = M.hoja('<h2>Corte de caja</h2><p class="muted" style="margin-top:-6px">Cuenta el dinero que hay en la caja (billetes y monedas).</p>' + cuadroCorte(r) +
      '<label class="f mt"><span>¿Cuánto dinero contaste?</span><input class="inp lg" id="co-tot" inputmode="decimal" placeholder="$0.00" autofocus></label>' +
      '<details class="cj-den"><summary>' + ic("banknote", 18) + " Ayúdame a contar billete por billete</summary><div class=\"cj-den-g\">" +
      DENOM.map(function (d) { return '<label><span>' + (d < 1 ? "50¢" : "$" + d) + '</span><input class="inp" inputmode="numeric" data-d="' + d + '" placeholder="0"></label>' }).join("") + "</div></details>" +
      '<div id="co-dif"></div><label class="f"><span>Nota (opcional)</span><input class="inp" id="co-nota" maxlength="300" placeholder="Ej. faltaron $20 de un cambio"></label>' +
      '<button class="btn ok block lg" id="co-ok">Cerrar caja y guardar corte</button>', { ancha: true });
    var tot = $("#co-tot", h), dif = $("#co-dif", h);
    function pintarDif() {
      if (tot.value.trim() === "") { dif.innerHTML = ""; return }
      var d = M.r2(M.num(tot.value) - Number(r.esperado));
      dif.innerHTML = '<div class="note ' + (Math.abs(d) < 0.01 ? "info" : d > 0 ? "warn" : "bad") + '">' + (Math.abs(d) < 0.01 ? ic("circle-check", 18) + " <b>¡Cuadra perfecto!</b>" : d > 0 ? ic("triangle-alert", 18) + " <b>Sobran " + money(d) + "</b>" : ic("triangle-alert", 18) + " <b>Faltan " + money(-d) + "</b>") + "</div>";
    }
    tot.oninput = pintarDif;
    $(".cj-den-g", h).oninput = function () {
      var s = 0; $$("[data-d]", h).forEach(function (i) { var n = Math.max(0, Math.floor(M.num(i.value) || 0)); cnt[i.dataset.d] = n; s += n * Number(i.dataset.d) });
      tot.value = M.r2(s); pintarDif();
    };
    $("#co-ok", h).onclick = function () {
      if (tot.value.trim() === "") return M.toast("Escribe cuánto dinero contaste", "bad");
      var b = this; b.disabled = true;
      var conteo = Object.keys(cnt).some(function (x) { return cnt[x] }) ? cnt : null;
      M.sb.rpc("mos_caja_cerrar", { c: k.id, contado: M.num(tot.value), nota: $("#co-nota", h).value, conteo: conteo }).then(function (q) {
        b.disabled = false; if (q.error) return M.error(q.error);
        M.toast("Corte guardado ✓", "ok"); render(); verCorte(q.data);
      });
    };
  }
  function textoCorte(k) {
    var r = k.resumen || {};
    return "Corte de caja · " + M.negocio.nombre + "\n" + M.fecha(k.abierta) + " · " + M.hora(k.abierta) + " a " + M.hora(k.cerrada) + "\n\n" +
      "Fondo inicial: " + money(r.fondo) + "\nVentas en efectivo: " + money(r.efectivo) + (r.ingresos ? "\nDinero que se metió: " + money(r.ingresos) : "") +
      "\nGastos: −" + money(r.gastos) + (r.retiros ? "\nRetiros: −" + money(r.retiros) : "") + "\nDebía haber: " + money(r.esperado) + "\nSe contó: " + money(k.contado) +
      "\nDiferencia: " + (Math.abs(k.diferencia) < 0.01 ? "cuadró" : (k.diferencia > 0 ? "sobró " : "faltó ") + money(Math.abs(k.diferencia))) +
      "\n\nTotal vendido: " + money(r.total_ventas) + " (" + r.n_ventas + " ventas)" + (Number(r.tarjeta) ? "\nTarjeta: " + money(r.tarjeta) : "") +
      (Number(r.transferencia) ? "\nTransferencia: " + money(r.transferencia) : "") + (Number(r.fiado) ? "\nFiado: " + money(r.fiado) : "") + (k.nota ? "\n\nNota: " + k.nota : "");
  }
  function verCorte(k) {
    if (!k) return;
    var r = k.resumen || {};
    var h = M.hoja('<h2>Corte del ' + esc(M.fecha(k.abierta)) + '</h2><p class="muted" style="margin-top:-6px">' + M.hora(k.abierta) + " a " + M.hora(k.cerrada) + "</p>" +
      '<div class="cj-res">' + badgeDif(Number(k.diferencia)) + "</div>" + cuadroCorte(r) +
      '<div class="cj-cuadro mt">' + filaResumen("Se contó", money(k.contado), "tot") + "</div>" + otrosPagos(r) +
      '<div id="co-movs"></div>' + (k.nota ? '<div class="note info mt">' + esc(k.nota) + "</div>" : "") +
      '<div class="acts"><a class="btn alt" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(textoCorte(k)) + '">' + ic("send", 18) + ' Mandar por WhatsApp</a><button class="btn ghost" id="co-imp">Imprimir</button></div>', { ancha: true });
    $("#co-imp", h).onclick = function () { window.print() };
    M.sb.from("mos_caja_movs").select("*").eq("caja_id", k.id).order("creado").then(function (q) {
      var l = q.data || []; if (!l.length || !$("#co-movs", h)) return;
      $("#co-movs", h).innerHTML = '<div class="sec"><h2>Gastos y movimientos</h2></div><div class="list">' + l.map(function (m) {
        return '<div class="li"><span class="t"><b>' + esc(m.concepto) + "</b><small>" + TIPO_MOV[m.tipo][0] + " · " + M.hora(m.creado) + "</small></span><b>" + (m.tipo === "ingreso" ? "+" : "−") + money(m.monto) + "</b></div>";
      }).join("") + "</div>";
    });
  }
  function verVenta(x) {
    if (!x) return;
    var tot = x.total != null ? Number(x.total) : totalItems(x.items);
    var h = M.hoja('<h2>' + (x._pend ? "Venta por subir" : "Venta #" + x.folio) + "</h2>" + (x.cancelada ? '<div class="note bad">Esta venta está cancelada.</div>' : "") + ticketHtml(x, tot, x.folio) +
      (!x._pend && !x.cancelada && puedeInventario() ? '<div class="acts"><button class="btn danger" id="vv-c">Cancelar venta</button></div>' : ""));
    if ($("#vv-c", h)) $("#vv-c", h).onclick = function () {
      M.confirmar("¿Cancelar la venta #" + x.folio + "?", "Los productos regresan a tu inventario.", "Sí, cancelar", true).then(function (ok) {
        if (!ok) return;
        M.sb.rpc("mos_cancelar_venta", { p_id: x.id }).then(function (r) {
          if (r.error) return M.error(r.error);
          M.cargarProductos().then(function () { M.toast("Venta cancelada", "ok"); render() });
        });
      });
    };
  }

  // =====================================================================
  // PROVEEDORES
  // =====================================================================
  VISTAS.proveedores = function (v) {
    proveedores = null; cargando(v);
    cargarProveedores().then(function (ps) {
      v.innerHTML = '<div class="pagehead"><h1>Proveedores</h1><button class="btn" id="pv-n">＋ Nuevo</button></div>' +
        (ps.length ? '<div class="list">' + ps.map(function (p) {
          return '<div class="li"><span class="thumb">' + ic("handshake", 20) + '</span><button class="t" style="background:none;border:0;text-align:left;font:inherit;cursor:pointer;padding:0" data-e="' + p.id + '"><b>' + esc(p.nombre) + "</b><small>" + [p.telefono, p.rfc, p.dia_visita && "Visita: " + p.dia_visita].filter(Boolean).map(esc).join(" · ") + "</small></button>" +
            (p.telefono ? '<a class="btn alt sm" target="_blank" rel="noopener" href="' + M.wa(p.telefono, "Hola, soy de " + M.negocio.nombre + ".") + '">' + ic("smartphone", 18) + '</a>' : "") + "</div>";
        }).join("") + "</div>" : '<div class="card empty"><div class="ic">' + ic("handshake", 40, 1.5) + '</div><b>Sin proveedores</b>Agrégalos para pedirles mercancía y cambios por WhatsApp. Al subir una factura XML se agregan solos.</div>');
      $("#pv-n", v).onclick = function () { formProveedor(null, render) };
      $$("[data-e]", v).forEach(function (b) { b.onclick = function () { formProveedor(ps.filter(function (p) { return p.id === b.dataset.e })[0], render) } });
    });
  };
  function formProveedor(p, alGuardar) {
    var n = !p; p = p || {};
    var h = M.hoja('<h2>' + (n ? "Nuevo proveedor" : "Editar proveedor") + '</h2><form id="fv"><label class="f"><span>Nombre *</span><input class="inp" name="nombre" value="' + esc(p.nombre || "") + '" autofocus placeholder="Ej. Bimbo, Lala, Distribuidora…"></label>' +
      '<label class="f"><span>WhatsApp</span><input class="inp" name="telefono" inputmode="tel" value="' + esc(p.telefono || "") + '" placeholder="10 dígitos"></label>' +
      '<div class="grid2"><label class="f"><span>RFC</span><input class="inp" name="rfc" value="' + esc(p.rfc || "") + '"></label><label class="f"><span>Día que pasa</span><input class="inp" name="dia_visita" value="' + esc(p.dia_visita || "") + '" placeholder="Ej. martes"></label></div>' +
      '<button class="btn block lg">Guardar</button></form>');
    $("#fv", h).onsubmit = function (e) {
      e.preventDefault(); var f = this, d = { nombre: f.nombre.value.trim(), telefono: f.telefono.value.trim(), rfc: f.rfc.value.trim().toUpperCase(), dia_visita: f.dia_visita.value.trim() };
      if (!d.nombre) return M.toast("Escribe el nombre", "bad");
      (n ? M.sb.from("mos_proveedores").insert(Object.assign({ negocio_id: M.negocio.id }, d)) : M.sb.from("mos_proveedores").update(d).eq("id", p.id)).select().single().then(function (r) {
        if (r.error) return M.error(r.error);
        proveedores = null; M.cerrarHoja(); M.toast("Proveedor guardado ✓", "ok"); cargarProveedores().then(function () { alGuardar && alGuardar(r.data) });
      });
    };
  }

  // =====================================================================
  // MI NEGOCIO (ajustes)
  // =====================================================================
  VISTAS.ajustes = function (v) {
    var n = M.negocio, caps = n.capacidades || {};
    v.innerHTML = '<div class="pagehead"><h1>Mi negocio</h1></div><form id="aj"><div class="card"><h2>Datos</h2>' +
      '<label class="f"><span>Nombre del negocio</span><input class="inp" name="nombre" value="' + esc(n.nombre) + '"></label>' +
      '<div class="grid2"><label class="f"><span>Estado</span><select class="inp" name="estado">' + GIROS.estados.map(function (e) { return "<option" + (e === n.estado ? " selected" : "") + ">" + e + "</option>" }).join("") + '</select></label><label class="f"><span>Alcaldía o municipio</span><input class="inp" name="municipio" value="' + esc(n.municipio || "") + '"></label></div>' +
      '<label class="f"><span>WhatsApp del negocio</span><input class="inp" name="telefono" inputmode="tel" value="' + esc(n.telefono || "") + '"></label>' +
      '<p class="muted small" style="margin:0">Tipo de negocio: <b>' + M.giro.icono + " " + esc(M.giro.nombre) + "</b></p></div>" +
      '<div class="card"><h2>Funciones</h2><p class="muted small">Prende sólo lo que usas.</p>' + Object.keys(GIROS.capacidades).map(function (k) {
        var c = GIROS.capacidades[k];
        return '<label class="check"><input type="checkbox" name="cap_' + k + '"' + (caps[k] ? " checked" : "") + '><span><b>' + esc(c.pregunta.replace(/^¿|\?$/g, "")) + '</b><br><span class="muted small">' + esc(c.ayuda) + "</span></span></label>";
      }).join("") +
      '<label class="f mt"><span>Avisarme de caducidades con cuántos días de anticipación</span><input class="inp" name="diasAviso" inputmode="numeric" value="' + M.diasAviso() + '" style="max-width:120px"></label></div>' +
      '<div class="card"><h2>Personas que usan el sistema</h2><p class="muted small" style="margin:0">Pronto podrás dar acceso a tus cajeros con permisos limitados (no verán costos ni ganancias).</p></div>' +
      '<div class="acts"><button class="btn lg">Guardar cambios</button></div></form>' +
      '<div class="card mt"><div class="row wrap"><button class="btn alt install" onclick="M.pedirInstalar()">' + ic("download", 18) + ' Instalar como app</button><button class="btn ghost" id="aj-salir">Cerrar sesión</button></div></div>';
    $("#aj-salir", v).onclick = salir;
    $("#aj", v).onsubmit = function (e) {
      e.preventDefault(); var f = this, c = {};
      Object.keys(GIROS.capacidades).forEach(function (k) { if (f["cap_" + k].checked) c[k] = true });
      if (!c.caducidad) delete c.reclamoProveedor;
      var d = Math.max(1, Math.min(365, parseInt(f.diasAviso.value, 10) || 7)); c.diasAviso = d;
      var upd = { nombre: f.nombre.value.trim() || n.nombre, estado: f.estado.value, municipio: f.municipio.value.trim(), telefono: f.telefono.value.trim(), capacidades: c };
      M.sb.from("mos_negocios").update(upd).eq("id", n.id).select().single().then(function (r) {
        if (r.error) return M.error(r.error);
        M.usarNegocio(r.data, M.rol); pintarShell(); render(); M.toast("Cambios guardados ✓", "ok");
      });
    };
  };

  M.iconoLector = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M3 5h2v14H3zM7 5h1v14H7zM10 5h2v14h-2zM14 5h1v14h-1zM17 5h1v14h-1zM20 5h1v14h-1z"/><rect x="1" y="11.3" width="22" height="1.4" fill="#e32d14"/></svg>';
  // =====================================================================
  // FOTO DEL TICKET DEL PROVEEDOR → entrada de mercancía (igual que en Los Ponpones: Tesseract en el celular)
  // =====================================================================
  var tk = null;
  var TK_SALTAR = /(sub ?-?total|\biva\b|ieps|impuesto|cambio|efectivo|tarjeta|\bpago|d[eé]bito|cr[eé]dito|ahorro|descuento|art[ií]culos|\brfc|folio|fecha|hora|cajer|ticket|gracias|tel[eé]fono|www|cliente|saldo|puntos|redondeo|recibido|transacc|autoriz|aprob|referencia|su compra|monedero|vendedor|ruta|pedido|remisi[oó]n|factura|domicilio|c\.?p\.?\s*\d)/i;
  var TK_PROVEEDORES = ["coca", "femsa", "pepsi", "bimbo", "marinela", "barcel", "lala", "alpura", "sabritas", "gamesa", "jumex", "bonafont", "danone", "nestl", "sigma", "fud", "peñafiel"];
  function tkNorm(t) { return String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim() }
  function tkNum(t) { return parseFloat(String(t).replace(/,(?=\d{3}\b)/g, "").replace(",", ".")) }
  // Lee los renglones: [cantidad] descripción [precio unitario] importe
  function tkParsear(texto) {
    var lineas = String(texto).split(/\n/).map(function (l) { return l.replace(/\s+/g, " ").trim() }).filter(Boolean), items = [], total = null, tienda = "";
    lineas.forEach(function (l, i) {
      if (i < 6 && !tienda) { var n = tkNorm(l); TK_PROVEEDORES.forEach(function (pv) { if (!tienda && n.indexOf(pv) >= 0) tienda = l }) }
      var montos = l.match(/\d{1,6}(?:,\d{3})*[.,]\d{2}(?!\d)/g); if (!montos) return;
      var importe = tkNum(montos[montos.length - 1]);
      if (/\btotal\b/i.test(l) && !/sub/i.test(l)) { if (total === null) total = importe; return }
      if (TK_SALTAR.test(l) || !(importe > 0)) return;
      var resto = l, codigo = (l.match(/\b\d{8,14}\b/) || [""])[0];
      var mc = resto.match(/^\s*(\d{1,4}(?:[.,]\d{1,3})?)\s*(?:pzas?|pz|cjs?|cajas?|paq|x)?\s+(?=[A-Za-zÁÉÍÓÚÑ])/i);
      var cant = mc ? tkNum(mc[1]) : null; if (mc) resto = resto.slice(mc[0].length);
      var pu = montos.length >= 2 ? tkNum(montos[montos.length - 2]) : null;
      if (cant && !pu) pu = M.r2(importe / cant);
      if (!cant && pu) { var q = importe / pu; cant = Math.abs(q - Math.round(q)) < 0.05 && Math.round(q) >= 1 ? Math.round(q) : 1; }
      if (!cant) { cant = 1; pu = importe }
      // Si cantidad × precio unitario no da el importe, casi siempre el lector se equivocó en el importe (p. ej. "1384" por "384"):
      // confiamos en el precio unitario y marcamos el renglón para que lo revisen.
      var dudoso = !!(pu && Math.abs(cant * pu - importe) > Math.max(1, importe * 0.05));
      var nombre = resto.replace(/\d{1,6}(?:,\d{3})*[.,]\d{2}(?!\d)/g, " ").replace(/\b\d{8,14}\b/g, " ").replace(/[$*#@|_=~]/g, " ")
        .replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü0-9 .\/%-]/g, " ").replace(/\s+/g, " ").trim();
      if (nombre.replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]/g, "").length < 3) return;
      nombre = nombre.toLowerCase().replace(/(^|\s)\S/g, function (c) { return c.toUpperCase() }).slice(0, 60);
      items.push({ nombre: nombre, cantidad: M.r3(cant), costo: M.r2(pu), codigo: codigo, dudoso: dudoso, importe: importe });
    });
    return { items: items, total: total, tienda: tienda.slice(0, 40) };
  }
  // Busca el producto de la tienda que más se parece al renglón del ticket
  function tkEmparejar(it) {
    if (it.codigo) { var pc = M.porCodigo(it.codigo); if (pc) return { id: pc.id, score: 1 } }
    var UNIDAD = /^(ml|l|lt|lts|g|gr|kg|pz|pza|pzas|oz|cj|paq|x)$/;
    var a = tkNorm(it.nombre).split(" ").filter(function (w) { return w.length > 1 || /\d/.test(w) }), mejor = null;
    if (!a.length) return null;
    M.productos.forEach(function (p) {
      var b = tkNorm(p.nombre).split(" ").filter(function (w) { return w.length > 1 }); if (!b.length) return;
      var comun = a.filter(function (w) { return b.some(function (x) { return x === w || (w.length > 3 && x.length > 3 && (x.indexOf(w) === 0 || w.indexOf(x) === 0)) }) });
      if (!comun.some(function (w) { return /[a-z]{3}/.test(w) && !UNIDAD.test(w) })) return;   // debe compartir al menos una palabra de verdad (no sólo "600 ml")
      var num = a.filter(function (w) { return /\d/.test(w) }), numOk = num.every(function (w) { return b.indexOf(w) >= 0 });
      var sc = comun.length / Math.max(a.length, b.length) + (num.length && numOk ? 0.15 : 0) - (num.length && !numOk ? 0.2 : 0);
      if (!mejor || sc > mejor.score) mejor = { id: p.id, score: sc };
    });
    return mejor && mejor.score >= 0.45 ? mejor : null;
  }
  function ticketAbrir() { tk = { paso: "elegir" }; ticketPintar() }
  function cargarTesseract() {
    if (window.Tesseract) return Promise.resolve();
    return new Promise(function (ok, no) {
      var sc = document.createElement("script"); sc.src = "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js";
      sc.onload = ok; sc.onerror = function () { no(new Error("No se pudo descargar el lector. Revisa tu internet.")) }; document.head.appendChild(sc);
    });
  }
  // Foto más legible: tamaño medido, gris y más contraste
  function ticketImagen(file) {
    return new Promise(function (ok, no) {
      var im = new Image(), u = URL.createObjectURL(file);
      im.onload = function () {
        var k = Math.min(1, 1800 / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        var x = c.getContext("2d"); x.drawImage(im, 0, 0, c.width, c.height);
        var d = x.getImageData(0, 0, c.width, c.height), a = d.data;
        for (var i = 0; i < a.length; i += 4) { var g = .3 * a[i] + .59 * a[i + 1] + .11 * a[i + 2]; g = Math.max(0, Math.min(255, (g - 128) * 1.5 + 140)); a[i] = a[i + 1] = a[i + 2] = g }
        x.putImageData(d, 0, 0); ok({ c: c, u: u });
      };
      im.onerror = function () { no(new Error("No se pudo abrir la imagen")) }; im.src = u;
    });
  }
  function ticketLeer(file) {
    if (!file) return;
    tk = { paso: "leer", msg: "Abriendo la foto…", pct: 3 }; ticketPintar();
    function avance(m, p) { tk.msg = m; tk.pct = p; var a = $("#tk-m"), b = $("#tk-b"); if (a) a.textContent = m; if (b) b.style.width = p + "%" }
    var foto;
    ticketImagen(file).then(function (im) { foto = im; tk.pv = im.u; ticketPintar(); avance("Preparando el lector… (la primera vez tarda un poco más)", 8); return cargarTesseract() })
      .then(function () {
        return Tesseract.createWorker("spa", 1, { logger: function (m) {
          if (m.status === "recognizing text") avance("Leyendo el ticket… " + Math.round(m.progress * 100) + "%", 20 + Math.round(m.progress * 78));
          else if (/load/.test(m.status)) avance("Preparando el lector… (la primera vez tarda un poco más)", Math.min(19, 8 + Math.round((m.progress || 0) * 11)));
        } });
      })
      .then(function (w) { return w.recognize(foto.c).then(function (r) { return w.terminate().then(function () { return r }) }) })
      .then(function (r) {
        var pt = tkParsear(r.data.text);
        pt.items.forEach(function (it) { var m = tkEmparejar(it); it.producto = m ? m.id : "nuevo" });
        tk = { paso: "revisar", items: pt.items, total: pt.total, tienda: pt.tienda, texto: r.data.text, pv: tk.pv };
        ticketPintar();
      })
      .catch(function (e) { tk = { paso: "elegir", err: (e && e.message) || String(e) }; ticketPintar() });
  }
  function ticketPintar() {
    var t = tk, h;
    if (t.paso === "elegir") {
      h = '<h2>' + ic("camera", 22) + ' Foto del ticket</h2><p class="body">Toma una foto del ticket o nota de tu proveedor (Coca, Pepsi, Bimbo…). Que se vea <b>derecho, completo y con buena luz</b>.</p>' +
        '<label class="btn block lg" for="tk-cam" style="cursor:pointer">' + ic("camera", 20) + ' Tomar foto</label><input type="file" id="tk-cam" accept="image/*" capture="environment" class="hide">' +
        '<label class="btn alt block lg mt" for="tk-gal" style="cursor:pointer">' + ic("download", 20) + ' Elegir de la galería</label><input type="file" id="tk-gal" accept="image/*" class="hide">' +
        '<p class="muted small mt">El ticket se lee aquí mismo en tu celular. Antes de guardar podrás corregir todo.</p>' + (t.err ? '<div class="note bad mt"><span>No se pudo leer: ' + esc(t.err) + "</span></div>" : "");
    } else if (t.paso === "leer") {
      h = '<h2>Leyendo el ticket…</h2>' + (t.pv ? '<img src="' + t.pv + '" alt="Ticket" style="max-height:220px;max-width:100%;display:block;margin:0 auto 12px;border-radius:12px">' : "") +
        '<p class="body center" id="tk-m">' + esc(t.msg || "Preparando…") + '</p><div style="height:8px;background:var(--surface-2);border-radius:8px;overflow:hidden"><i id="tk-b" style="display:block;height:100%;background:var(--primary);width:' + (t.pct || 3) + '%;transition:width .3s"></i></div>';
    } else {
      var opciones = M.productos.slice().sort(function (a, b) { return a.nombre.localeCompare(b.nombre) });
      h = '<h2>Revisa lo que leí</h2><p class="body small">Corrige nombres, cantidades o costos, quita con ✕ lo que no sea mercancía y elige a qué producto tuyo corresponde.' +
        (t.tienda ? ' <b>Proveedor: ' + esc(t.tienda) + "</b>" : "") + "</p>" +
        (t.items.length ? "" : '<div class="note warn"><span>No encontré renglones con precio. Prueba con otra foto más derecha y con más luz, o agrégalos abajo.</span></div>') +
        '<div id="tk-l">' + t.items.map(function (r, i) {
          var nuevo = r.producto === "nuevo";
          return '<div class="card" style="padding:12px;margin-bottom:10px" data-i="' + i + '"><div class="row"><input class="inp grow" data-k="nombre" value="' + esc(r.nombre) + '" aria-label="Nombre en el ticket"><button class="ibtn" data-quitar="' + i + '" aria-label="Quitar renglón">✕</button></div>' +
            '<div class="grid2 mt" style="margin-top:8px"><label class="f" style="margin:0"><span>Cantidad</span><input class="inp" data-k="cantidad" inputmode="decimal" value="' + r.cantidad + '"></label>' +
            '<label class="f" style="margin:0"><span>Costo c/u</span><input class="inp" data-k="costo" inputmode="decimal" value="' + r.costo + '"></label></div>' +
            '<label class="f" style="margin:8px 0 0"><span>Es mi producto…</span><select class="inp" data-k="producto"><option value="nuevo"' + (nuevo ? " selected" : "") + '>➕ Producto nuevo (lo doy de alta)</option>' +
            opciones.map(function (p) { return '<option value="' + p.id + '"' + (p.id === r.producto ? " selected" : "") + ">" + esc(p.nombre) + "</option>" }).join("") + "</select></label>" +
            (r.dudoso ? '<p class="xs" style="margin:6px 0 0;color:var(--warn)">⚠ Revisa: en el ticket leí importe ' + money(r.importe) + ", no cuadra con cantidad × costo.</p>" : "") +
            (nuevo ? '<p class="xs muted" style="margin:6px 0 0">Se dará de alta con precio sugerido de ' + money(precioSugerido(r.costo || 0)) + " (lo cambias después).</p>" : "") + "</div>";
        }).join("") + "</div>" +
        '<button class="btn ghost sm" id="tk-mas">＋ Agregar renglón</button>' +
        '<div class="total" style="margin:14px 0 4px"><span>Suma</span><b id="tk-s" style="font-size:24px"></b></div><p class="small" id="tk-w" style="color:var(--warn);margin:0 0 8px"></p>' +
        '<details class="small mt"><summary>Ver el texto que leí del ticket</summary><pre style="white-space:pre-wrap;font-size:12px;background:var(--surface-2);padding:10px;border-radius:10px">' + esc(t.texto || "") + "</pre></details>" +
        '<div class="acts"><button class="btn ghost" id="tk-otro">Leer otro</button><button class="btn" id="tk-ok">Pasar a la entrada</button></div>';
    }
    var hoja = M.hoja(h, { ancha: true });
    if (t.paso === "elegir") { $("#tk-cam", hoja).onchange = $("#tk-gal", hoja).onchange = function () { ticketLeer(this.files[0]) } }
    if (t.paso !== "revisar") return;
    function suma() {
      var sm = t.items.reduce(function (a, r) { return a + (M.num(r.cantidad) * M.num(r.costo)) }, 0);
      $("#tk-s", hoja).textContent = money(sm);
      $("#tk-w", hoja).textContent = t.total != null && Math.abs(t.total - sm) > 1 ? "El ticket dice TOTAL " + money(t.total) + ". Revisa si falta o sobra algo." : "";
    }
    $("#tk-l", hoja).oninput = $("#tk-l", hoja).onchange = function (e) {
      var k = e.target.dataset.k; if (!k) return; var r = t.items[+e.target.closest("[data-i]").dataset.i];
      r[k] = k === "nombre" || k === "producto" ? e.target.value : M.num(e.target.value);
      if (k === "producto" && e.type === "change") ticketPintar(); else suma();
    };
    $("#tk-l", hoja).onclick = function (e) { var b = e.target.closest("[data-quitar]"); if (b) { t.items.splice(+b.dataset.quitar, 1); ticketPintar() } };
    $("#tk-mas", hoja).onclick = function () { t.items.push({ nombre: "", cantidad: 1, costo: 0, producto: "nuevo" }); ticketPintar() };
    $("#tk-otro", hoja).onclick = ticketAbrir;
    $("#tk-ok", hoja).onclick = function () { ticketPasar(this) };
    suma();
  }
  function ticketPasar(btn) {
    var t = tk, filas = t.items.filter(function (r) { return (r.nombre || "").trim() && M.num(r.cantidad) > 0 });
    if (!filas.length) return M.toast("No hay renglones con nombre y cantidad", "bad");
    btn.disabled = true; btn.textContent = "Pasando…";
    var nuevos = filas.filter(function (r) { return r.producto === "nuevo" });
    var alta = nuevos.length ? M.sb.from("mos_productos").insert(nuevos.map(function (r) {
      return { negocio_id: M.negocio.id, nombre: r.nombre.trim(), categoria: "General", unidad: M.unidadesNegocio()[0], costo: M.r2(M.num(r.costo)), precio: precioSugerido(M.num(r.costo) || 0) || 1, minimo: M.giro.alertas.minimo };
    })).select() : Promise.resolve({ data: [] });
    alta.then(function (res) {
      if (res.error) throw res.error;
      (res.data || []).forEach(function (p, k) { M.productos.push(p); nuevos[k].producto = p.id });
      M.productos.sort(function (a, b) { return a.nombre.localeCompare(b.nombre) });
      nuevaEntrada(); entrada.origen = "foto";
      if (t.tienda && !entrada.proveedor_id && proveedores) {
        var n = tkNorm(t.tienda), pv = proveedores.filter(function (x) { var pn = tkNorm(x.nombre).split(" ")[0]; return pn.length > 2 && n.indexOf(pn) >= 0 })[0];
        if (pv) entrada.proveedor_id = pv.id;
      }
      filas.forEach(function (r) { var p = M.porId(r.producto); if (p) agregarLinea(p, M.r3(M.num(r.cantidad)), M.r2(M.num(r.costo))) });
      tk = null; M.cerrarHoja();
      M.toast(filas.length + " productos pasados a la entrada ✓ Revisa fechas de caducidad y guarda", "ok");
      if (ruta() === "entradas") render(); else location.hash = "#/entradas";
    }).catch(function (e) { btn.disabled = false; btn.textContent = "Pasar a la entrada"; M.error(e) });
  }
  M.tkParsear = tkParsear;   // para pruebas

  // =====================================================================
  // PLAN DE LA TIENDA: aviso de prueba, acceso pausado y "Mi plan"
  // =====================================================================
  var plataforma = null;
  function cargarPlataforma() {
    if (plataforma) return Promise.resolve(plataforma);
    return M.sb.from("mos_plataforma").select("*").eq("id", 1).maybeSingle().then(function (r) { plataforma = r.data || {}; return plataforma }).catch(function () { return {} });
  }
  function revisarAdmin() {
    if (M.esSuperAdmin !== undefined) return;
    M.esSuperAdmin = false;
    M.sb.rpc("mos_es_superadmin").then(function (r) { M.esSuperAdmin = !!r.data; if (M.esSuperAdmin && $("#view")) pintarShell() });
  }
  function avisoPlan() {
    if (!M.negocio || M.negocio.es_demo || M.rol !== "dueno") return "";
    var p = M.plan(); if (!p.conAcceso || p.dias == null || p.dias > 7) return "";
    var txt = p.k === "prueba" ? (p.dias <= 0 ? "Tu prueba gratis termina hoy." : "Tu prueba gratis termina en " + p.dias + (p.dias === 1 ? " día." : " días."))
                               : (p.dias <= 0 ? "Tu plan vence hoy." : "Tu plan vence en " + p.dias + (p.dias === 1 ? " día." : " días."));
    return '<div class="demo-bar">' + ic("hourglass", 18) + '<span class="grow"><b>' + txt + "</b> Paga para no perder el acceso a tu tienda.</span>" +
      '<a class="btn sm" href="#/plan">Ver cómo pagar</a></div>';
  }
  function datosPago(pl, n) {
    var precio = +((n && n.precio_mensual) || pl.precio_mensual || 0);
    var filas = [["Mensualidad", precio ? money(precio) + " al mes" : ""], ["Banco", pl.banco], ["Titular", pl.titular], ["CLABE / tarjeta", pl.clabe]].filter(function (x) { return x[1] });
    return '<div class="card" style="text-align:left">' + (filas.length ? filas.map(function (x) {
      return '<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--line-2)"><span class="muted small">' + x[0] + "</span><b" + (x[0].indexOf("CLABE") === 0 ? ' style="font-family:ui-monospace,monospace"' : "") + ">" + esc(x[1]) + "</b>" +
        (x[0].indexOf("CLABE") === 0 ? '<button class="btn sm ghost" data-copiar="' + esc(x[1]) + '">' + ic("copy", 14) + "</button>" : "") + "</div>";
    }).join("") : '<p class="muted small" style="margin:0">Pide los datos de pago al administrador.</p>') +
      (pl.nota_pago ? '<p class="small body" style="margin:10px 0 0">' + esc(pl.nota_pago) + "</p>" : "") + "</div>";
  }
  function formPago(pl, n) {
    var precio = +((n && n.precio_mensual) || pl.precio_mensual || 0);
    return '<form class="card mt" id="fpago" novalidate style="text-align:left"><h3 style="margin:0 0 10px">¿Ya pagaste? Avísanos</h3>' +
      '<div class="grid2"><label class="f"><span>Monto</span><input class="inp" name="monto" inputmode="decimal" value="' + (precio || "") + '"></label>' +
      '<label class="f"><span>Meses que pagas</span><select class="inp" name="meses"><option value="1">1 mes</option><option value="3">3 meses</option><option value="6">6 meses</option><option value="12">1 año</option></select></label></div>' +
      '<div class="grid2"><label class="f"><span>Cómo pagaste</span><select class="inp" name="metodo"><option>Transferencia</option><option>Depósito</option><option>Efectivo</option><option>Otro</option></select></label>' +
      '<label class="f"><span>Referencia o folio</span><input class="inp" name="referencia" maxlength="60" placeholder="Opcional"></label></div>' +
      '<button class="btn block lg">' + ic("badge-check", 18) + " Avisar que ya pagué</button>" +
      (pl.whatsapp ? '<a class="btn ghost block mt" target="_blank" rel="noopener" id="fpago-wa" href="#">' + ic("smartphone", 18) + " Mandar comprobante por WhatsApp</a>" : "") + "</form>";
  }
  function activarPago(el, alAvisar) {
    $$("[data-copiar]", el).forEach(function (b) { b.onclick = function () { M.copiar ? M.copiar(b.dataset.copiar) : (navigator.clipboard && navigator.clipboard.writeText(b.dataset.copiar), M.toast("Copiado ✓", "ok")) } });
    var f = $("#fpago", el); if (!f) return;
    var wa = $("#fpago-wa", el);
    if (wa) wa.onclick = function () {
      this.href = M.wa(plataforma.whatsapp, "Hola, soy de " + M.negocio.nombre + " (" + M.user.email + "). Te mando el comprobante de pago de Mostrador: " + money(M.num(f.monto.value)) + (f.referencia.value ? ", referencia " + f.referencia.value : "") + ".");
    };
    f.onsubmit = function (e) {
      e.preventDefault(); var m = M.num(f.monto.value); if (!(m > 0)) return M.toast("Escribe el monto que pagaste", "bad");
      var b = $("button.btn", f); b.disabled = true;
      M.sb.rpc("mos_reportar_pago", { n: M.negocio.id, p: { monto: m, meses: +f.meses.value, metodo: f.metodo.value, referencia: f.referencia.value.trim() } }).then(function (r) {
        b.disabled = false; if (r.error) return M.error(r.error);
        M.toast("Listo, le avisamos al administrador ✓ En cuanto lo confirme se activa tu tienda.", "ok"); if (alAvisar) alAvisar();
      });
    };
  }
  function listaPagos(pagos) {
    if (!pagos || !pagos.length) return "";
    return '<div class="sec"><h2>Tus pagos</h2></div><div class="list">' + pagos.map(function (p) {
      return '<div class="li"><span class="thumb">' + ic("banknote", 20) + '</span><span class="t"><b>' + money(p.monto) + " · " + p.meses + (p.meses === 1 ? " mes" : " meses") + "</b><small>" + M.fecha(p.creado) + (p.hasta ? " · cubre hasta " + M.fecha(p.hasta) : "") + "</small></span>" +
        '<span class="badge ' + ({ confirmado: "ok", pendiente: "warn", rechazado: "bad" }[p.estado]) + '">' + ({ confirmado: "Confirmado", pendiente: "Por confirmar", rechazado: "Rechazado" }[p.estado]) + "</span></div>";
    }).join("") + "</div>";
  }
  // Pantalla cuando la tienda no tiene acceso (prueba vencida, bloqueada) o el usuario está desactivado
  function pantallaPausada(tipo) {
    var n = M.negocio || {}, p = M.plan(n), dueno = M.rol === "dueno";
    var titulo = tipo === "usuario" ? "Tu acceso está desactivado" : p.k === "bloqueada" ? "Tu tienda está pausada" : "Tu prueba gratis terminó";
    var texto = tipo === "usuario" ? "El administrador desactivó tu usuario en " + esc(n.nombre || "esta tienda") + ". Habla con el dueño de la tienda o con el administrador."
      : p.k === "bloqueada" ? (n.motivo_bloqueo ? "Motivo: <strong>" + esc(n.motivo_bloqueo) + "</strong>. " : "") + "Tus datos están a salvo. Paga para volver a usar tu tienda."
      : "Tu prueba terminó el " + M.fecha(n.prueba_hasta || n.pagado_hasta) + ". Tus productos y ventas están guardados: en cuanto pagues vuelves a entrar tal como lo dejaste.";
    app.innerHTML = '<div class="auth"><div class="box" style="max-width:480px"><div class="brand"><span class="logo">' + ic("store", 20, 2) + '</span><span class="ellipsis">' + esc(n.nombre || "Mostrador") + "</span></div>" +
      '<div class="empty" style="padding:20px 0 8px"><div class="ic">' + ic(tipo === "usuario" ? "lock" : "hourglass", 44, 1.5) + "</div><b>" + titulo + '</b><span class="body">' + texto + "</span></div>" +
      '<div id="pp-cont"></div><div class="acts"><button class="btn ghost" id="pp-rev">' + ic("refresh-cw", 17) + ' Ya me dieron acceso</button><button class="btn ghost" id="pp-salir">' + ic("log-out", 17) + " Salir</button></div></div></div>";
    $("#pp-salir").onclick = salir;
    $("#pp-rev").onclick = function () { M.usuarioActivo = undefined; arrancar() };
    if (tipo === "usuario" || !dueno) { if (tipo !== "usuario") $("#pp-cont").innerHTML = '<p class="body center">Pídele al dueño de la tienda que pague para volver a usarla.</p>'; return }
    Promise.all([cargarPlataforma(), M.sb.from("mos_pagos").select("*").eq("negocio_id", n.id).order("creado", { ascending: false }).limit(10)]).then(function (x) {
      var pl = x[0], pagos = (x[1] && x[1].data) || [], pend = pagos.some(function (q) { return q.estado === "pendiente" });
      var c = $("#pp-cont"); if (!c) return;
      c.innerHTML = (pend ? '<div class="note info"><span>Ya nos avisaste de un pago. En cuanto el administrador lo confirme, tu tienda se activa sola (toca “Ya me dieron acceso”).</span></div>' : "") +
        '<h3 style="margin:8px 0">Cómo pagar</h3>' + datosPago(pl, n) + formPago(pl, n) + listaPagos(pagos);
      activarPago(c, function () { pantallaPausada(tipo) });
    });
  }
  VISTAS.plan = function (v) {
    cargando(v);
    Promise.all([cargarPlataforma(), M.sb.from("mos_pagos").select("*").eq("negocio_id", M.negocio.id).order("creado", { ascending: false }).limit(20)]).then(function (x) {
      var pl = x[0], pagos = (x[1] && x[1].data) || [], p = M.plan(), n = M.negocio;
      var estado = p.k === "activa" ? '<span class="badge ok">Activa</span> hasta el <b>' + M.fecha(p.vence) + "</b>" : '<span class="badge warn">Prueba gratis</span> hasta el <b>' + M.fecha(p.vence) + "</b>";
      v.innerHTML = '<div class="pagehead"><h1>Mi plan</h1></div><div class="kpis"><div class="kpi dark"><span class="muted small">Tu tienda</span><b style="font-size:20px">' + (p.k === "activa" ? "Activa" : "En prueba") + '</b><span class="muted xs">hasta el ' + M.fecha(p.vence) + "</span></div>" +
        '<div class="kpi ' + (p.dias <= 7 ? "warn" : "") + '"><span class="muted small">Te quedan</span><b>' + Math.max(0, p.dias) + '</b><span class="muted xs">' + (p.dias === 1 ? "día" : "días") + "</span></div></div>" +
        '<p class="body mt">' + estado + ". Para seguir usando Mostrador, paga antes de esa fecha; lo que pagues se suma a partir de ahí.</p>" +
        '<div class="sec"><h2>Cómo pagar</h2></div>' + datosPago(pl, n) + formPago(pl, n) + listaPagos(pagos);
      activarPago(v, function () { render() });
    });
  };

  // =====================================================================
  // RECORRIDO GUIADO: ilumina cada sección del menú y explica para qué sirve
  // =====================================================================
  function claveRecorrido() { return "mostrador-recorrido-" + (M.user && M.user.id) }
  function sinRecorrido() { try { return !!localStorage.getItem("mostrador-sin-recorrido") } catch (e) { return true } }   // pruebas automáticas
  function yaVioRecorrido() { try { return sinRecorrido() || !!localStorage.getItem(claveRecorrido()) } catch (e) { return true } }
  function textoSeccion(id) {
    var cad = M.tiene("caducidad"), gran = M.tiene("granel") || M.tiene("medidas"), fiado = M.tiene("fiado");
    return {
      inicio: "Tu resumen del día: cuánto vendiste, tu ganancia y lo que necesita tu atención. Es lo primero que ves al abrir.",
      vender: "Tu caja. Escanea o toca los productos y cobra en efectivo, tarjeta o transferencia" + (fiado ? " (o fiado)" : "") + "." +
        (gran ? " Lo de granel lo vendes por kilo o por dinero: “dame $20 de jamón”." : "") + " Funciona aunque se vaya el internet.",
      productos: "Tu catálogo. Escanea un código de barras y el producto aparece solo, con nombre y foto: tú sólo pones el precio. Aquí ves cuánto tienes de cada uno.",
      entradas: "Cuando llega mercancía. Escanéala, sube la factura XML o tómale foto al ticket de tu proveedor (Coca, Pepsi, Bimbo…) y tu inventario se suma solo." + (cad ? " Aquí anotas la fecha de caducidad." : ""),
      alertas: "Te avisa lo que se está acabando" + (cad ? ", lo que se va a vencer y lo que tu proveedor te debe cambiar" : "") + ". Desde aquí armas tu pedido y lo mandas por WhatsApp.",
      ventas: "Todas tus ventas: hoy, 7 y 30 días, cuánto ganaste y lo que más vendes. Aquí también cancelas una venta.",
      caja: "Tu corte de caja. En la mañana la abres con el dinero con que empiezas, anotas los gastos que pagas de la caja y en la noche cuentas el dinero: te decimos si sobra o falta.",
      proveedores: "Tus proveedores con su WhatsApp, para pedirles mercancía o cambios con un solo toque.",
      lector: "Conecta tu pistola lectora de códigos (Bluetooth o USB) y pruébala. Una vez conectada, sirve en cualquier pantalla.",
      plan: "Tu plan de Mostrador: hasta cuándo tienes acceso, cómo pagar y avisar que ya pagaste.",
      ajustes: "Los datos de tu negocio y las funciones que usas: granel, fiado, caducidades… Prende sólo lo que necesites."
    }[id] || "";
  }
  function pasosRecorrido(opts) {
    var movil = !window.matchMedia("(min-width: 900px)").matches;
    var pasos = [{ ic: "sparkles", t: opts.nuevo ? "¡Tu negocio está listo!" : "Bienvenido a " + esc(M.negocio.nombre),
      d: "Te enseño para qué sirve cada sección. Toma menos de un minuto." }];
    M.modulosActivos().forEach(function (m) {
      var enMas = movil && !m.movil;
      pasos.push({ sel: movil ? (m.movil ? '.tabbar [data-r="' + m.id + '"]' : "#mas") : '.side [data-r="' + m.id + '"]',
        ic: m.ic, t: esc(m.t), pre: enMas ? "Dentro de «Más»" : "", d: textoSeccion(m.id) });
    });
    pasos.push({ sel: movil ? "#lec" : "#lec", ic: "bell", t: "Arriba, siempre a la mano",
      d: "El código de barras te lleva al lector, la campana a tus alertas (con el número de avisos) y tu inicial es tu sesión." });
    var vacio = !M.productos.length && puedeInventario();
    pasos.push({ ic: "circle-check", t: "¡Listo, ya conoces Mostrador!", fin: true,
      d: vacio ? "Empieza dando de alta tus productos: escanea su código y nosotros ponemos el nombre y la foto."
               : "Cuando quieras repasar, toca «Cómo funciona» en el menú." });
    return pasos;
  }
  function recorrido(opts) {
    opts = opts || {};
    if (!M.negocio || !$("#view")) return;
    cerrarRecorrido(); M.cerrarHoja();
    if (ruta() !== "inicio") location.hash = "#/inicio";
    var pasos = pasosRecorrido(opts), i = 0;
    var w = document.createElement("div"); w.className = "tour"; w.id = "tour";
    w.innerHTML = '<div class="tour-hole"></div><div class="tour-card" role="dialog" aria-modal="true" aria-live="polite"></div>';
    document.body.appendChild(w); document.body.classList.add("noscroll");
    var hole = $(".tour-hole", w), card = $(".tour-card", w);
    function terminar(irAProductos) {
      try { localStorage.setItem(claveRecorrido(), "1") } catch (e) {}
      cerrarRecorrido();
      if (irAProductos) { location.hash = "#/productos"; setTimeout(escanearAlta, 120) }
    }
    function pintar() {
      var p = pasos[i], el = p.sel ? $(p.sel) : null, r = el && el.offsetParent !== null ? el.getBoundingClientRect() : null;
      var vacio = p.fin && !M.productos.length && puedeInventario();
      card.innerHTML = '<div class="row" style="gap:12px;align-items:flex-start"><span class="tour-ic">' + ic(p.ic || "sparkles", 22) + '</span><div class="grow">' +
        (p.pre ? '<div class="xs muted" style="margin-bottom:2px">' + p.pre + "</div>" : "") + "<h3 style=\"margin:0 0 4px;font-size:17px\">" + p.t + '</h3><p class="body small" style="margin:0">' + p.d + "</p></div></div>" +
        '<div class="row between" style="margin-top:16px"><span class="tour-dots">' + pasos.map(function (x, k) { return '<i class="' + (k === i ? "on" : "") + '"></i>' }).join("") + "</span>" +
        '<span class="row" style="gap:6px">' + (i > 0 && !p.fin ? '<button class="btn ghost sm" data-t="atras">Atrás</button>' : (!p.fin ? '<button class="btn ghost sm" data-t="saltar">Saltar</button>' : "")) +
        (p.fin ? (vacio ? '<button class="btn ghost sm" data-t="cerrar">Después</button><button class="btn sm" data-t="productos">' + ic("scan-barcode", 16) + " Agregar productos</button>" : '<button class="btn sm" data-t="cerrar">¡Empezar!</button>')
               : '<button class="btn sm" data-t="sig">' + (i === 0 ? "Comenzar" : "Siguiente") + "</button>") + "</span></div>";
      // Luz sobre la sección y globo junto a ella
      var vw = window.innerWidth, vh = window.innerHeight, cw = Math.min(360, vw - 24);
      card.style.width = cw + "px";
      if (r) {
        var pad = 6; hole.style.cssText = "top:" + (r.top - pad) + "px;left:" + (r.left - pad) + "px;width:" + (r.width + pad * 2) + "px;height:" + (r.height + pad * 2) + "px";
        var ch = card.offsetHeight, top, left;
        if (r.right + 16 + cw < vw && r.left < vw / 3) { left = r.right + 16; top = Math.max(12, Math.min(r.top + r.height / 2 - ch / 2, vh - ch - 12)) }   // menú lateral: a la derecha
        else { left = Math.max(12, Math.min(r.left + r.width / 2 - cw / 2, vw - cw - 12)); top = r.top > vh / 2 ? r.top - ch - 16 : r.bottom + 16 }        // barra: arriba o abajo
        card.style.top = Math.max(12, top) + "px"; card.style.left = left + "px"; card.classList.remove("centro");
      } else {
        hole.style.cssText = "top:50%;left:50%;width:0;height:0";
        card.style.top = ""; card.style.left = ""; card.classList.add("centro");
      }
      var b = $('[data-t="sig"],[data-t="cerrar"],[data-t="productos"]', card); if (b) b.focus();
    }
    card.onclick = function (e) {
      var t = e.target.closest("[data-t]"); if (!t) return;
      var a = t.dataset.t;
      if (a === "sig") { i = Math.min(i + 1, pasos.length - 1); pintar() }
      else if (a === "atras") { i = Math.max(i - 1, 0); pintar() }
      else terminar(a === "productos");
    };
    w.onkeydown = function (e) { if (e.key === "Escape") terminar(false); if (e.key === "ArrowRight") { i = Math.min(i + 1, pasos.length - 1); pintar() } if (e.key === "ArrowLeft") { i = Math.max(i - 1, 0); pintar() } };
    recorrido.alCambiar = function () { if ($("#tour")) pintar() };
    window.addEventListener("resize", recorrido.alCambiar);
    pintar();
  }
  function cerrarRecorrido() {
    var t = $("#tour"); if (t) t.parentNode.removeChild(t);
    document.body.classList.remove("noscroll");
    if (recorrido.alCambiar) window.removeEventListener("resize", recorrido.alCambiar);
  }
  M.recorrido = recorrido;

  // =====================================================================
  // PISTOLA LECTORA: qué hacer con cada código según la pantalla
  // =====================================================================
  function puntoLector() { var d = $("#lec-dot"); if (d) d.classList.toggle("hide", !(M.lector.activo || M.lector.estadoBLE() === "conectado")) }
  document.addEventListener("mostrador:lector", puntoLector);
  M.alEscanear = function (code) {
    puntoLector();
    if (!M.negocio || !$("#view")) return;
    var r = ruta(), hoja = $("#sheet");
    if (r === "lector") return; // la pantalla de prueba lo muestra ella misma
    if (hoja) {
      var man = $("#scan-man", hoja);
      if (man) { $("input", man).value = code; man.dispatchEvent(new Event("submit", { cancelable: true })); return } // cámara abierta
      if ($("#altalote", hoja)) return altaAgregar(code)                                                // agregar varios
      if (!$(".sheet[data-carrito]")) { M.sonar(false); return M.toast("Termina o cierra esta ventana antes de escanear otro producto", "bad") }
    }
    var p = M.porCodigo(code);
    if (r === "vender") { if (p) agregar(p); else codigoDesconocido(code); return }
    if (r === "entradas" && puedeInventario()) {
      if (p) { var n = agregarLinea(p); M.sonar(true); avisoLinea(p, n); render() }
      else altaPorCodigo(code, function (np) { agregarLinea(np); render() });
      return;
    }
    if (p) { M.sonar(true); detalleProducto(p) }
    else if (puedeInventario()) altaPorCodigo(code);
    else codigoDesconocido(code);
  };

  VISTAS.lector = function (v) {
    var L = M.lector, ble = L.bleDisponible(), est = L.estadoBLE();
    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    v.innerHTML = '<div class="pagehead"><h1>Lector de códigos</h1></div>' +
      '<div class="card" id="lp-prueba" style="text-align:center;padding:28px 16px"><div style="transform:scale(2.4);height:56px;padding-top:16px">' + M.iconoLector + '</div><h2 id="lp-t">Escanea cualquier producto para probar</h2>' +
      '<p class="muted" id="lp-s" style="margin:0">No necesitas tocar nada: apunta la pistola y dispara.</p><div id="lp-r"></div></div>' +
      '<div class="card"><div class="row between"><h2 style="margin:0">Pistola Bluetooth (modo teclado)</h2><span class="badge ' + (L.activo ? "ok" : "") + '" id="lp-hid">' + (L.activo ? "✓ Funcionando" : "Esperando lectura") + "</span></div>" +
      '<p class="body small mt">Es el modo que traen casi todas las pistolas. Funciona en <b>Android, iPhone y PC</b>.</p><ol class="small body" style="padding-left:20px;margin:0">' +
      "<li>Enciende la pistola y ponla en <b>modo Bluetooth HID / teclado</b> (lo indica su manual; casi siempre es escanear un código de configuración).</li>" +
      "<li>En tu " + (ios ? "iPhone: <b>Ajustes → Bluetooth</b>" : "celular: <b>Ajustes → Bluetooth → Vincular dispositivo</b>") + " y elige la pistola.</li>" +
      "<li>Regresa aquí y escanea un producto. Si aparece arriba, ¡listo! Ya funciona en Vender, Productos y Entradas.</li></ol>" +
      '<div class="note info mt small"><span>Al conectar la pistola, ' + (ios ? "el iPhone oculta el teclado de la pantalla. Para escribir, apaga la pistola o toca dos veces su botón (depende del modelo)." : "Android puede ocultar el teclado de la pantalla. Para que siga apareciendo: Ajustes → Idioma y teclado → Teclado físico → activa “Mostrar teclado en pantalla”.") + "</span></div>" +
      '<div class="note warn small" style="margin:0"><span>Si la pistola escribe letras raras o le faltan números: configúrala en idioma de teclado <b>US / Inglés</b> y con <b>Enter (CR)</b> al final, desde su manual.</span></div></div>' +
      '<div class="card"><div class="row between"><h2 style="margin:0">Conexión directa (BLE)</h2><span class="badge ' + (est === "conectado" ? "ok" : est === "desconectado" ? "warn" : "") + '">' + (est === "conectado" ? "✓ " + esc(L.ble.nombre) : est === "desconectado" ? "Reconectando…" : "Sin conectar") + "</span></div>" +
      '<p class="body small mt">Para pistolas que se conectan directo con la app (sin vincularlas en Ajustes). ' + (ble ? "Disponible en este navegador." : "<b>No disponible aquí:</b> sólo funciona en Chrome de Android o computadora (no en iPhone). Usa el modo teclado.") + "</p>" +
      (ble ? '<div class="row wrap">' + (est === "sin" ? '<button class="btn" id="lp-ble">' + ic("bluetooth", 18) + ' Conectar lector Bluetooth</button>' : '<button class="btn ghost" id="lp-desc">Desconectar</button>') + "</div>" : "") + "</div>" +
      '<div class="card"><h2>Lector USB</h2><p class="body small" style="margin:0">Conéctalo a la computadora (o al celular con un adaptador OTG). Funciona igual que el modo teclado, sin configurar nada.</p></div>';
    if ($("#lp-ble", v)) $("#lp-ble", v).onclick = function () {
      var b = this; b.disabled = true; b.textContent = "Buscando lectores…";
      M.lector.conectarBLE().then(function (x) { M.toast("Conectado a " + x.nombre + " ✓", "ok"); render() }).catch(function (e) {
        b.disabled = false; b.innerHTML = ic("bluetooth", 18) + " Conectar lector Bluetooth";
        if (e && e.name === "NotFoundError") return; // canceló la ventana
        M.error(e);
      });
    };
    if ($("#lp-desc", v)) $("#lp-desc", v).onclick = function () { M.lector.desconectarBLE(); render() };
    var quitar = M.lector.escuchar(function (code, origen) {
      if (!$("#lp-prueba")) return quitar();
      var p = M.porCodigo(code);
      $("#lp-hid").textContent = "✓ Funcionando"; $("#lp-hid").className = "badge ok";
      $("#lp-t").textContent = "✓ Leído: " + code; $("#lp-s").textContent = origen === "bluetooth" ? "Por conexión directa (BLE)" : "Por pistola (modo teclado)";
      var r = $("#lp-r");
      if (p) { M.sonar(true); r.innerHTML = '<div class="list mt" style="text-align:left"><button class="li" id="lp-p">' + thumb(p) + '<span class="t"><b>' + esc(p.nombre) + "</b><small>" + money(p.precio) + " · tienes " + M.cant(p.existencia, p.unidad) + "</small></span>›</button></div>"; $("#lp-p").onclick = function () { detalleProducto(p) } }
      else {
        r.innerHTML = '<p class="muted mt">Buscando en el catálogo…</p>';
        M.buscarCodigo(code).then(function (c) {
          if (!$("#lp-r")) return; M.sonar(!!c);
          r.innerHTML = '<div class="note ' + (c ? "info" : "warn") + ' mt" style="text-align:left"><div class="grow">' + (c ? "<b>" + esc(c.nombre) + "</b><br>Está en el catálogo, pero aún no en tu tienda." : "Este código no está en tu tienda ni en el catálogo.") + "</div>" +
            (puedeInventario() ? '<button class="btn sm" id="lp-alta">Darlo de alta</button>' : "") + "</div>";
          if ($("#lp-alta")) $("#lp-alta").onclick = function () { if (c) altaRapida(Object.assign({}, c, { codigo: code })); else formProducto(null, { codigo: code, yaBuscado: true }) };
        });
      }
    });
  };

  arrancar();
})();
