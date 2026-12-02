# Condomínio dos Bancários I — moradores e encomendas

App web (celular primeiro) com dois perfis: o **morador** se cadastra e cadastra quem mora com ele; a **administração/portaria** registra encomendas com foto, o morador é avisado no app com a foto e um código de retirada, e a administração confirma a retirada pelo código.

Node 20 ou mais novo. Uma dependência: `@libsql/client`, que lê um SQLite em arquivo local ou um banco SQLite remoto (Turso). As fotos ficam dentro do banco, então o app não depende do disco do servidor.

## Rodar

```bash
npm install
npm start            # http://localhost:3000
```

Com Docker:

```bash
docker build -t condominio .
docker run -p 3000:3000 -e ADMIN_PASSWORD=troque-esta -v $PWD/data:/app/data condominio
```

## Variáveis de ambiente

| Variável | Padrão | Para que serve |
|---|---|---|
| `PORT` | `3000` | Porta HTTP (a hospedagem define sozinha) |
| `DATABASE_URL` | `file:./data/condominio.db` | Banco. Arquivo local (`file:/caminho/arquivo.db`) ou remoto (`libsql://<banco>.turso.io`) |
| `DATABASE_AUTH_TOKEN` | vazio | Token do banco remoto (só para `libsql://`) |
| `ADMIN_EMAIL` | `admin@bancarios.com` | E-mail da conta de administração criada no primeiro boot |
| `ADMIN_PASSWORD` | sorteada | Senha dessa conta. Se ficar vazia, uma senha aleatória é gerada e **aparece uma vez no log** do primeiro boot |
| `TORRES` | `A,B,C,D` | Torres que aparecem no cadastro, separadas por vírgula |
| `SEED_DEMO` | `false` | `true` cria 4 moradores fictícios (senha `morador123`, ex.: `maria@exemplo.com`) para teste |

Veja `.env.example`.

## Primeiro boot

Quando o banco está vazio, o app cria as tabelas e **uma** conta de administração com `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Ela só é criada uma vez: mudar a variável depois não altera a senha (dá para trocar a senha pelo próprio app). Moradores se cadastram sozinhos na tela inicial.

## Hospedagem gratuita (Render)

1. Suba esta pasta para um repositório no GitHub.
2. No Render: **New > Blueprint** e aponte para o repositório (ele lê o `render.yaml`), ou **New > Web Service** com build `npm ci --omit=dev` e start `npm start`.
3. Preencha `ADMIN_PASSWORD`.
4. **Importante:** no plano gratuito o disco do Render é apagado a cada reinício, novo deploy ou depois de 15 min sem acesso. Se o banco ficar em arquivo, os cadastros e as encomendas se perdem. Para os dados ficarem, crie um banco gratuito no Turso e preencha `DATABASE_URL` (`libsql://...`) e `DATABASE_AUTH_TOKEN`. O código é o mesmo, só muda a variável.

`/healthz` responde `{"ok":true}` para a verificação de saúde.

## Estrutura

- `server.js`: servidor HTTP, API e banco
- `public/`: interface (HTML, CSS e JS, sem build)
- `Dockerfile`, `render.yaml`: arquivos de hospedagem

## Fica para depois

Aviso por e-mail ou WhatsApp, recuperação de senha, a administração editar ou desativar moradores, aprovação de cadastro novo.
