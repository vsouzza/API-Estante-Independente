# Estante Independente API

API de prática com `json-server` e `json-server-auth` para o projeto React **Estante Independente**. Os dados ficam em um arquivo JSON local (`db.json`).

## Iniciar

Requer Node.js 18 ou superior.

```bash
npm install
npm run dev
```

Base: `http://localhost:3000`. Para restaurar os dados de exemplo, pare o servidor e execute `npm run reset` (copia `db.seed.json` para `db.json`). Livros enviados pelo formulário ficam em `public/images/books/uploads/`; o `reset` não apaga esses arquivos.

Outros comandos: `npm test` (testes da API) e `npm run check:data` (valida o `db.seed.json`).

## Recursos e campos

| Recurso | Campos |
| --- | --- |
| `users` | `id`, `nome`, `email`, `password`, `perfil` (`"leitor"` ou `"autor"`) |
| `categorias` | `id`, `nome`, `identificador` |
| `produtos` | `id`, `titulo`, `autor`, `generoId`, `nota`, `precoAvulso`, `imagem`, `ativo`, `descricaoCurta`, `descricaoLonga` |
| `favoritos` | `id`, `userId`, `livroId` (livros favoritados por cada leitor) |
| `avaliacoes` | `id`, `livroId`, `userId`, `nomeAutor`, `nota`, `comentario`, `criadoEm` |

`generoId` é o `id` de uma categoria. `nota` vai de 0 a 10; livros novos começam com `0`.

## Contas de exemplo e perfis

| Nome | E-mail | Perfil |
| --- | --- | --- |
| Anthony | `Anthony@gmail.com` | leitor |
| Vinicius | `Vinicius@gmail.com` | **autor** |
| Emilli | `Emilli@gmail.com` | leitor |
| Beatriz | `Beatriz@gmail.com` | leitor |

As senhas ficam criptografadas no `db.json`. O `POST /login` devolve `accessToken` e `user` (com `perfil`), o que permite ao front saber se quem entrou é leitor ou autor.

Regras do campo `perfil`:

- contas criadas por `POST /register` sempre nascem como `leitor`, mesmo que o corpo peça `autor`;
- ninguém altera o próprio `perfil` por `PUT`/`PATCH /users/:id`;
- para tornar alguém autor, edite o `perfil` direto no `db.json` (com o servidor parado).

## Permissões

| Recurso | Leitura | Escrita |
| --- | --- | --- |
| `/produtos` | pública | **somente autor** logado: cadastrar, editar e excluir (`403` para leitor, `401` sem login) |
| `/favoritos` | só os do próprio leitor | **somente leitor** logado (autor recebe `403`) |
| `/categorias` | pública | usuário autenticado |
| `/avaliacoes` | pública | autor da avaliação (`userId`) |
| `/users/:id` | o próprio usuário | o próprio usuário |

Envie `Authorization: Bearer SEU_TOKEN` nas rotas protegidas. O token expira em uma hora.

## Cadastrar livro (`POST /produtos`)

Requer um autor logado. Envie `multipart/form-data` com todos os campos abaixo, mais o arquivo no campo **`imagem`**:

| Campo | Regra |
| --- | --- |
| `titulo` | texto, até 150 caracteres |
| `autor` | texto, até 100 caracteres |
| `generoId` | `id` de uma categoria existente |
| `precoAvulso` | número maior ou igual a zero |
| `descricaoCurta` | texto, até 400 caracteres |
| `descricaoLonga` | texto, até 3000 caracteres |
| `imagem` | PNG, JPEG, WebP ou GIF de até 5 MB |

Opcional: `ativo` (`false` para esconder o livro; o padrão é `true`). A `nota` não é aceita: o servidor sempre grava `0`.

```ts
const dados = new FormData();
dados.append('titulo', 'Novo Livro');
dados.append('autor', 'Nome da Autora');
dados.append('generoId', '1');
dados.append('precoAvulso', '29.9');
dados.append('descricaoCurta', 'Texto para o card');
dados.append('descricaoLonga', 'Texto para a página do livro');
dados.append('imagem', arquivoSelecionado); // File

const resposta = await fetch('http://localhost:3000/produtos', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}` },
  body: dados, // não defina Content-Type: o navegador inclui o boundary
});
```

O servidor salva a imagem em `public/images/books/uploads/` e responde `201` com o livro criado (`imagem` fica como `/images/books/uploads/ID.ext`). Erros: `400` campo inválido ou imagem ausente, `401` sem login, `403` usuário não é autor, `413` arquivo acima de 5 MB, `415` arquivo que não é imagem aceita.

## Editar livro (`PATCH /produtos/:id`)

Também exige um autor logado e usa `multipart/form-data` com os mesmos campos do cadastro. O arquivo `imagem` é **opcional**: sem ele a capa continua a mesma; com ele, a capa antiga enviada pelo formulário é apagada. Responde `200` com o livro atualizado (`404` se não existir).

## Excluir livro (`DELETE /produtos/:id`)

Exige um autor logado **e que seja o dono do livro**: cada livro guarda o `autorId` de quem o cadastrou (definido pela API, nunca pelo corpo da requisição) e outro autor recebe `403`. Remove o livro, as avaliações e os favoritos dele e a capa enviada pelo formulário (as capas de exemplo nunca são apagadas). Responde `200` ou `404`.

## Favoritos

Somente leitores favoritam livros. Cada leitor enxerga e altera apenas os próprios favoritos.

| Chamada | Resultado |
| --- | --- |
| `GET /favoritos` | lista os favoritos de quem está logado |
| `POST /favoritos` com `{ "livroId": 2 }` | `201` ao criar; `200` se já era favorito; `400` se o livro não existe; `403` para autor |
| `DELETE /favoritos/:id` | remove um favorito seu (`404` se não for seu) |

O `/db` (que mostraria o banco inteiro, com os hashes das senhas) responde `403`.

## Consultas úteis

```text
GET /produtos
GET /produtos/2
GET /produtos?generoId=1
GET /categorias
GET /avaliacoes?livroId=2
GET /produtos/2?_embed=avaliacoes
```

As versões das dependências estão fixadas para manter a compatibilidade do `json-server-auth` com o `json-server` 0.x. Este projeto é um mock para aula, com dados compartilhados por todos que usam a mesma instância.
