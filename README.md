# Concordia - prova de conceito de assinatura GOV.BR

Esta prova de conceito testa um fluxo sem integração direta com o GOV.BR:

1. o sistema gera um PDF-desafio individual;
2. a pessoa assina o PDF no portal oficial;
3. o sistema recebe o PDF assinado;
4. o verificador confere integridade, identidade do certificado, CPF, cadeia de
   confiança e vinculação ao PDF originalmente emitido.

O objetivo desta pasta é descobrir, com um documento real, quais garantias o
assinador GOV.BR fornece e como o PDF é transformado durante a assinatura. Isto
ainda não é um validador de produção nem substitui o VALIDAR do ITI.

## Artefato pronto para assinatura

O desafio atual esta em:

`output/pdf/concordia-desafio-govbr.pdf`

Para concluir o experimento:

1. Acesse <https://assinador.iti.br/>.
2. Envie `output/pdf/concordia-desafio-govbr.pdf`.
3. Posicione a representação visual da assinatura dentro da caixa reservada.
4. Assine com uma conta GOV.BR prata ou ouro.
5. Baixe o resultado sem imprimir, converter ou reexportar o PDF.
6. Salve-o como `input/concordia-desafio-govbr-assinado.pdf`.

Depois disso, execute:

```powershell
python -m pip install -r requirements.txt
python poc/obter_cadeia_govbr.py
python poc/verificar_assinatura.py
```

O verificador grava o diagnóstico detalhado em
`output/poc/relatorio-validacao.json` e não exibe o CPF completo no terminal.

## Gerar outro desafio

```powershell
python poc/gerar_desafio.py
```

Gerar novamente substitui o PDF e o registro do desafio. Um PDF assinado deve
sempre ser verificado contra o `challenge.json` produzido junto com ele.

## Criterios observados

O verificador procura:

- exatamente uma assinatura PDF;
- integridade criptográfica da assinatura;
- cobertura integral da revisao assinada;
- alteracoes incrementais posteriores;
- cadeia até uma raiz contida no pacote oficial indicado pelo Governo Digital;
- organizacao `GOV-BR` no certificado do signatario;
- CPF no OID `2.16.76.1.3.1`;
- carimbo do tempo, se presente;
- preservação byte a byte do PDF original como prefixo do PDF assinado;
- desafio individual esperado no conteudo.

O último critério é deliberadamente estrito. Se o assinador reescrever o PDF,
o relatório marcará a vinculação como inconclusiva. Esse é um dos principais
resultados que esta prova de conceito pretende medir.
