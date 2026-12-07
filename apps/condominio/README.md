# Assistente do condomínio

Experimento: um assistente para o celular que responde, por voz ou por texto,
perguntas de moradores com base nos documentos oficiais do condomínio
(convenção, regimento interno, atas, comunicados, editais). Ainda sem login.

- **Voz**: API Realtime da OpenAI (`gpt-realtime-2.1`) por WebRTC, direto do
  navegador. O servidor só emite um token efêmero (10 min) e executa as buscas.
- **Texto**: Responses API (`gpt-5.4-mini`) com a mesma ferramenta de busca.
- **Busca**: os PDFs são lidos no servidor; páginas digitalizadas passam por OCR
  com um modelo de visão da OpenAI. O texto é dividido em trechos e indexado
  com embeddings (`text-embedding-3-small`) + busca por palavras-chave. O índice
  fica em `data/indice.json` e só é refeito quando os documentos mudam.
- Cada resposta mostra os trechos consultados, com link para a página do PDF.

## Como funciona

```
celular ──WebRTC (áudio)──────────────► OpenAI Realtime
   │  ▲      eventos: chamada de ferramenta "buscar_documentos"
   │  └──────────────────────────────┐
   ├─ POST /api/voz/sessao ──► servidor ──► OpenAI (token efêmero)
   ├─ POST /api/buscar ──────► servidor (índice em memória)
   └─ POST /api/chat ────────► servidor ──► OpenAI Responses + busca
```

A chave da OpenAI nunca vai para o navegador.

## Rodar localmente

```bash
npm install
cp .env.example .env          # preencha OPENAI_API_KEY
# copie os PDFs para apps/condominio/documentos/
npm run condominio:indexar    # extrai texto, faz OCR e gera o índice
npm run condominio            # http://localhost:3000 (ou CONDOMINIO_PORT/PORT do .env)
```

Microfone no celular exige HTTPS; localmente, teste a voz no navegador do
computador (localhost é aceito como contexto seguro).

## Publicar no Replit

1. Importe o repositório no Replit (o arquivo `.replit` da raiz já aponta para
   este app).
2. Em **Secrets**, crie `OPENAI_API_KEY`. Opcional: `CONDOMINIO_NOME` (ex.:
   `do Condomínio Piazza Verde`) e `CONDOMINIO_CODIGO_ACESSO`.
3. Arraste os PDFs da pasta "Documentos moradores" do Drive para
   `apps/condominio/documentos/` no painel de arquivos.
4. No Shell: `npm install && npm run condominio:indexar`. O OCR das atas e da
   convenção digitalizadas leva alguns minutos e roda uma vez só (o resultado
   fica em `apps/condominio/data/cache/`).
5. Clique em **Run** para testar e depois em **Deploy**.
6. Depois do deploy, abra `https://<seu-app>/api/estado` e confira se
   `documentos` lista os arquivos. Se vier vazio, o deploy não levou a pasta
   `documentos/`; nesse caso suba os PDFs de novo e rode o passo 4 antes de
   republicar.

Para incluir documentos novos: coloque o arquivo na pasta e rode
`npm run condominio:indexar` de novo (ou só reinicie o servidor, que reindexa
sozinho quando detecta mudança). Só os arquivos novos passam por OCR.

Os documentos e o índice **não vão para o Git** (`.gitignore`): o repositório é
público e as atas têm nomes e unidades de moradores.

## Configuração

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `OPENAI_API_KEY` | (obrigatória) | Chat, voz, OCR e embeddings |
| `CONDOMINIO_NOME` | `do condomínio` | Aparece no título e nas instruções do assistente |
| `CONDOMINIO_CODIGO_ACESSO` | (vazio) | Se definido, pede um código antes de usar. O link `https://<app>/?codigo=XYZ` já entra direto |
| `CONDOMINIO_MODELO_TEXTO` | `gpt-5.4-mini` | Modelo do chat de texto |
| `CONDOMINIO_MODELO_VOZ` | `gpt-realtime-2.1` | Modelo da conversa por voz (`gpt-realtime-2.1-mini` sai mais barato) |
| `CONDOMINIO_VOZ` | `marin` | Voz do assistente |
| `CONDOMINIO_MODELO_TRANSCRICAO` | `gpt-4o-mini-transcribe` | Transcrição da fala do morador, mostrada na tela |
| `CONDOMINIO_MODELO_OCR` | `gpt-5.4-mini` | OCR das páginas digitalizadas |
| `CONDOMINIO_MODELO_EMBEDDING` | `text-embedding-3-small` | Embeddings do índice |
| `CONDOMINIO_LIMITE_CHAT_HORA` | `60` | Perguntas de texto por IP por hora |
| `CONDOMINIO_LIMITE_VOZ_HORA` | `15` | Sessões de voz por IP por hora |
| `CONDOMINIO_PROXIES` | `1` | Quantos proxies à frente do app são confiáveis para achar o IP real (Replit = 1; rodando direto, use 0) |
| `CONDOMINIO_DOCUMENTOS` / `CONDOMINIO_DADOS` | `documentos` / `data` | Pastas, relativas a `apps/condominio` |

## Limitações deste experimento

- Sem login: qualquer pessoa com o link usa a chave da OpenAI do projeto. O
  limite por IP e o código de acesso reduzem o risco, mas não substituem login.
- Os documentos ficam acessíveis a quem tiver o link (são servidos para o
  morador conferir a fonte).
- A busca de voz é executada pelo navegador, que repassa os resultados ao
  modelo. Para produção, vale mover isso para uma conexão lateral no servidor.

## Testes

```bash
npm run condominio:test
```
