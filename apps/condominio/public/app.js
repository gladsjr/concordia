// Assistente do condomínio: chat de texto e conversa por voz (OpenAI Realtime via WebRTC).

const $ = (seletor) => document.querySelector(seletor);
const conversa = $("#conversa");
const entrada = $("#entrada");
const botaoEnviar = $("#enviar");
const botaoMicrofone = $("#microfone");
const painelVoz = $("#painel-voz");
const estadoVoz = $("#estado-voz");
const audioVoz = $("#audio-voz");

const CHAVE_CODIGO = "condominio:codigo";
const historico = []; // { papel: "usuario" | "assistente", texto }
let codigo = new URLSearchParams(location.search).get("codigo") || localStorage.getItem(CHAVE_CODIGO) || "";
let aguardandoTexto = false;
let voz = null; // sessão de voz ativa

if (new URLSearchParams(location.search).has("codigo")) {
  localStorage.setItem(CHAVE_CODIGO, codigo);
  history.replaceState(null, "", location.pathname);
}

// ---------- utilidades ----------

async function api(caminho, corpo) {
  const resposta = await fetch(caminho, {
    method: corpo === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...(codigo ? { "x-codigo-acesso": codigo } : {}) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo)
  });
  const dados = await resposta.json().catch(() => ({}));
  if (resposta.status === 401) {
    pedirCodigo(true);
    throw new Error("Informe o código de acesso.");
  }
  if (!resposta.ok) throw new Error(dados.erro || `Erro ${resposta.status}`);
  return dados;
}

function escapar(texto) {
  return texto.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Markdown mínimo e seguro: parágrafos, listas, negrito e itálico. */
function markdown(texto) {
  const linhas = escapar(texto).split("\n");
  let html = "";
  let lista = null;
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
  const fecharLista = () => {
    if (lista) html += `</${lista}>`;
    lista = null;
  };
  let paragrafo = [];
  const fecharParagrafo = () => {
    if (paragrafo.length) html += `<p>${inline(paragrafo.join("<br>"))}</p>`;
    paragrafo = [];
  };
  for (const linha of linhas) {
    const item = linha.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/);
    if (item) {
      fecharParagrafo();
      const tipo = item[1] ? "ol" : "ul";
      if (lista !== tipo) {
        fecharLista();
        html += `<${tipo}>`;
        lista = tipo;
      }
      html += `<li>${inline(item[2])}</li>`;
    } else if (!linha.trim()) {
      fecharParagrafo();
      fecharLista();
    } else {
      fecharLista();
      paragrafo.push(linha.replace(/^#+\s*/, ""));
    }
  }
  fecharParagrafo();
  fecharLista();
  return html;
}

function linkDocumento(fonte) {
  const parametro = codigo ? `?codigo=${encodeURIComponent(codigo)}` : "";
  return `/documentos/${encodeURIComponent(fonte.arquivo)}${parametro}#page=${fonte.pagina}`;
}

function rolar() {
  conversa.scrollTop = conversa.scrollHeight;
}

function esconderBoasVindas() {
  $("#boas-vindas").hidden = true;
}

function adicionarMensagem(papel, conteudo, opcoes = {}) {
  esconderBoasVindas();
  const div = document.createElement("div");
  div.className = `mensagem ${papel}`;
  if (opcoes.html) div.innerHTML = conteudo;
  else div.textContent = conteudo;
  conversa.append(div);
  rolar();
  return div;
}

function anexarFontes(div, fontes) {
  if (!fontes?.length) return;
  const unicas = [...new Map(fontes.map((f) => [`${f.arquivo}#${f.pagina}`, f])).values()];
  const bloco = document.createElement("div");
  bloco.className = "fontes";
  bloco.innerHTML =
    "Trechos consultados: " +
    unicas.map((f) => `<a href="${linkDocumento(f)}" target="_blank" rel="noopener">${escapar(f.titulo)}, p. ${f.pagina}</a>`).join("");
  div.append(bloco);
  rolar();
}

function mostrarErro(mensagem) {
  adicionarMensagem("erro", mensagem);
}

// ---------- estado e código de acesso ----------

async function carregarEstado() {
  const situacao = $("#situacao");
  try {
    const estado = await fetch("/api/estado").then((r) => r.json());
    if (estado.nome && estado.nome !== "do condomínio") {
      $("#titulo").textContent = `Assistente ${estado.nome}`;
      document.title = $("#titulo").textContent;
    }
    situacao.classList.remove("alerta");
    if (!estado.iaConfigurada) {
      situacao.textContent = "Servidor sem chave da OpenAI configurada";
      situacao.classList.add("alerta");
    } else if (estado.base.situacao === "indexando") {
      situacao.textContent = "Lendo os documentos… (pode levar alguns minutos)";
      setTimeout(carregarEstado, 8000);
    } else if (estado.base.situacao === "erro") {
      situacao.textContent = "Não consegui carregar os documentos";
      situacao.classList.add("alerta");
    } else {
      situacao.textContent = `${estado.documentos.length} documento(s) na base`;
    }
    const lista = $("#lista-documentos ul");
    lista.innerHTML = estado.documentos
      .map((d) => `<li><a href="${linkDocumento({ arquivo: d.arquivo, pagina: 1 })}" target="_blank" rel="noopener">${escapar(d.titulo)}</a></li>`)
      .join("");
    $("#lista-documentos").hidden = estado.documentos.length === 0;
    if (estado.exigeCodigo && !codigo) pedirCodigo(false);
  } catch {
    situacao.textContent = "Sem conexão com o servidor";
    situacao.classList.add("alerta");
  }
}

function pedirCodigo(invalido) {
  const dialogo = $("#dialogo-codigo");
  $("#erro-codigo").hidden = !invalido || !codigo;
  if (!dialogo.open) dialogo.showModal();
}

$("#form-codigo").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  codigo = $("#campo-codigo").value.trim();
  try {
    await api("/api/acesso", {});
    localStorage.setItem(CHAVE_CODIGO, codigo);
    $("#dialogo-codigo").close();
    carregarEstado();
  } catch {
    $("#erro-codigo").hidden = false;
  }
});

// ---------- chat de texto ----------

async function enviarTexto(texto) {
  texto = texto.trim();
  if (!texto) return;
  if (voz?.canal?.readyState === "open") {
    enviarTextoNaVoz(texto);
    return;
  }
  if (aguardandoTexto) return;
  aguardandoTexto = true;
  adicionarMensagem("usuario", texto);
  historico.push({ papel: "usuario", texto });
  const carregando = adicionarMensagem("assistente", '<span class="digitando"><span></span><span></span><span></span></span>', { html: true });
  try {
    const { resposta, fontes } = await api("/api/chat", { mensagens: historico.slice(-12) });
    carregando.innerHTML = markdown(resposta || "Não encontrei uma resposta.");
    anexarFontes(carregando, fontes);
    historico.push({ papel: "assistente", texto: resposta });
  } catch (erro) {
    carregando.remove();
    historico.pop();
    mostrarErro(erro.message);
  } finally {
    aguardandoTexto = false;
    rolar();
  }
}

function ajustarEntrada() {
  entrada.style.height = "auto";
  entrada.style.height = `${Math.min(entrada.scrollHeight, 140)}px`;
  const temTexto = entrada.value.trim().length > 0;
  botaoEnviar.hidden = !temTexto;
  botaoMicrofone.hidden = temTexto && !voz;
}

entrada.addEventListener("input", ajustarEntrada);
entrada.addEventListener("keydown", (evento) => {
  if (evento.key === "Enter" && !evento.shiftKey && !evento.isComposing) {
    evento.preventDefault();
    $("#formulario").requestSubmit();
  }
});

$("#formulario").addEventListener("submit", (evento) => {
  evento.preventDefault();
  const texto = entrada.value;
  entrada.value = "";
  ajustarEntrada();
  enviarTexto(texto);
});

$("#sugestoes").addEventListener("click", (evento) => {
  if (evento.target instanceof HTMLButtonElement) enviarTexto(evento.target.textContent);
});

$("#limpar").addEventListener("click", () => {
  encerrarVoz();
  historico.length = 0;
  conversa.querySelectorAll(".mensagem").forEach((m) => m.remove());
  $("#boas-vindas").hidden = false;
});

// ---------- voz (OpenAI Realtime via WebRTC) ----------

function definirEstadoVoz(estado, texto) {
  painelVoz.dataset.estado = estado;
  estadoVoz.textContent = texto;
}

async function iniciarVoz() {
  if (voz) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    mostrarErro("Este navegador não permite conversa por voz. Use o chat de texto.");
    return;
  }
  // No iOS o áudio precisa ser liberado dentro do toque do usuário.
  audioVoz.play().catch(() => {});

  const sessao = { pc: null, canal: null, microfone: null, mensagens: new Map(), fontesPendentes: [] };
  voz = sessao;
  painelVoz.hidden = false;
  botaoMicrofone.classList.add("ativo");
  definirEstadoVoz("conectando", "Conectando…");
  esconderBoasVindas();

  try {
    const microfone = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    if (voz !== sessao) {
      // encerrada enquanto o navegador pedia permissão do microfone
      microfone.getTracks().forEach((t) => t.stop());
      return;
    }
    sessao.microfone = microfone;
    const { token } = await api("/api/voz/sessao", {});
    if (voz !== sessao) return; // encerrada durante a conexão (encerrarVoz já parou o microfone)

    const pc = new RTCPeerConnection();
    sessao.pc = pc;
    pc.ontrack = (evento) => {
      audioVoz.srcObject = evento.streams[0];
      audioVoz.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if (["failed", "closed"].includes(pc.connectionState)) {
        if (voz !== sessao) return;
        mostrarErro("A conversa por voz caiu.");
        encerrarVoz();
      }
    };
    pc.addTrack(microfone.getTracks()[0], microfone);

    const canal = pc.createDataChannel("oai-events");
    sessao.canal = canal;
    canal.addEventListener("open", () => definirEstadoVoz("ouvindo", "Pode falar, estou ouvindo."));
    canal.addEventListener("message", (evento) => tratarEventoVoz(JSON.parse(evento.data)));

    const oferta = await pc.createOffer();
    await pc.setLocalDescription(oferta);
    const resposta = await fetch("https://api.openai.com/v1/realtime/calls", {
      method: "POST",
      body: oferta.sdp,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/sdp" }
    });
    if (!resposta.ok) throw new Error(`A OpenAI recusou a conexão de voz (${resposta.status}).`);
    await pc.setRemoteDescription({ type: "answer", sdp: await resposta.text() });
  } catch (erro) {
    if (voz !== sessao) return; // o morador já encerrou
    const mensagem =
      erro?.name === "NotAllowedError"
        ? "Sem permissão para usar o microfone. Libere o acesso nas configurações do navegador."
        : erro.message || "Não consegui iniciar a conversa por voz.";
    mostrarErro(mensagem);
    encerrarVoz();
  }
}

function encerrarVoz() {
  if (!voz) return;
  const atual = voz;
  voz = null;
  atual.canal?.close();
  atual.pc?.close();
  atual.microfone?.getTracks().forEach((t) => t.stop());
  audioVoz.srcObject = null;
  painelVoz.hidden = true;
  botaoMicrofone.classList.remove("ativo");
  ajustarEntrada();
}

function enviarEventoVoz(evento) {
  if (voz?.canal?.readyState === "open") voz.canal.send(JSON.stringify(evento));
}

function enviarTextoNaVoz(texto) {
  adicionarMensagem("usuario", texto);
  historico.push({ papel: "usuario", texto });
  enviarEventoVoz({
    type: "conversation.item.create",
    item: { type: "message", role: "user", content: [{ type: "input_text", text: texto }] }
  });
  enviarEventoVoz({ type: "response.create" });
}

function mensagemVoz(itemId, papel) {
  let registro = voz.mensagens.get(itemId);
  if (!registro) {
    const div = adicionarMensagem(papel, "");
    div.innerHTML = `<span class="voz-tag">🎙 voz</span><span class="texto"></span>`;
    registro = { div, texto: "" };
    voz.mensagens.set(itemId, registro);
  }
  return registro;
}

async function tratarEventoVoz(evento) {
  if (!voz) return;
  switch (evento.type) {
    case "input_audio_buffer.speech_started":
      definirEstadoVoz("ouvindo", "Ouvindo…");
      break;
    case "input_audio_buffer.speech_stopped":
      definirEstadoVoz("pensando", "Pensando…");
      // reserva o lugar da fala do morador, que é transcrita logo depois
      if (evento.item_id) mensagemVoz(evento.item_id, "usuario");
      break;
    case "conversation.item.input_audio_transcription.completed": {
      const registro = mensagemVoz(evento.item_id, "usuario");
      registro.texto = (evento.transcript || "").trim() || "(áudio)";
      registro.div.querySelector(".texto").textContent = registro.texto;
      historico.push({ papel: "usuario", texto: registro.texto });
      rolar();
      break;
    }
    case "response.output_audio_transcript.delta": {
      definirEstadoVoz("falando", "Respondendo… (pode interromper falando)");
      const registro = mensagemVoz(evento.item_id, "assistente");
      registro.texto += evento.delta;
      registro.div.querySelector(".texto").textContent = registro.texto;
      rolar();
      break;
    }
    case "response.output_audio_transcript.done": {
      const registro = mensagemVoz(evento.item_id, "assistente");
      registro.texto = evento.transcript || registro.texto;
      registro.div.querySelector(".texto").textContent = registro.texto;
      historico.push({ papel: "assistente", texto: registro.texto });
      if (voz.fontesPendentes.length) {
        anexarFontes(registro.div, voz.fontesPendentes);
        voz.fontesPendentes = [];
      }
      break;
    }
    case "response.done":
      await tratarFimDeResposta(evento.response);
      break;
    case "output_audio_buffer.stopped":
      definirEstadoVoz("ouvindo", "Pode falar, estou ouvindo.");
      break;
    case "error":
      console.warn("Erro da sessão de voz", evento.error);
      if (evento.error?.code !== "response_cancel_not_active") mostrarErro(evento.error?.message || "Erro na conversa por voz.");
      break;
  }
}

async function tratarFimDeResposta(resposta) {
  const chamadas = (resposta?.output || []).filter((item) => item.type === "function_call");
  if (chamadas.length === 0) return;
  definirEstadoVoz("buscando", "Consultando os documentos…");
  for (const chamada of chamadas) {
    let saida;
    try {
      const { consulta } = JSON.parse(chamada.arguments || "{}");
      const resultado = await api("/api/buscar", { consulta: String(consulta || "") });
      saida = resultado.saida;
      voz?.fontesPendentes.push(...resultado.fontes);
    } catch (erro) {
      saida = JSON.stringify({ erro: `Falha na busca: ${erro.message}` });
    }
    enviarEventoVoz({ type: "conversation.item.create", item: { type: "function_call_output", call_id: chamada.call_id, output: saida } });
  }
  enviarEventoVoz({ type: "response.create" });
}

botaoMicrofone.addEventListener("click", () => (voz ? encerrarVoz() : iniciarVoz()));
$("#encerrar-voz").addEventListener("click", encerrarVoz);
window.addEventListener("pagehide", encerrarVoz);

carregarEstado();
ajustarEntrada();
