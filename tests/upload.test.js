const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcryptjs');

const SENHA = 'senha-de-teste-123';

test('perfis, login e cadastro de livro com imagem', async () => {
  const root = path.join(__dirname, '..');
  const temporario = fs.mkdtempSync(path.join(os.tmpdir(), 'estante-api-'));
  const banco = path.join(temporario, 'db.json');
  const pastaPublica = path.join(temporario, 'public');

  const dados = JSON.parse(fs.readFileSync(path.join(root, 'db.json'), 'utf8'));
  const hash = bcrypt.hashSync(SENHA, 4);
  dados.users.forEach((usuario) => { usuario.password = hash; });
  fs.writeFileSync(banco, JSON.stringify(dados));
  fs.mkdirSync(pastaPublica, { recursive: true });

  process.env.DB_FILE = banco;
  process.env.PUBLIC_DIR = pastaPublica;
  const app = require('../server');

  const servidor = await new Promise((resolve) => {
    const instancia = app.listen(0, '127.0.0.1', () => resolve(instancia));
  });
  const base = `http://127.0.0.1:${servidor.address().port}`;

  const capa = fs.readFileSync(path.join(root, 'public', 'images', 'a-casa-das-mares.jpg'));
  const totalProdutos = () => JSON.parse(fs.readFileSync(banco, 'utf8')).produtos.length;

  function formulario(arquivo = capa, alteracoes = {}) {
    const campos = {
      titulo: 'Livro de Teste',
      autor: 'Autor de Teste',
      generoId: '1',
      precoAvulso: '29.90',
      descricaoCurta: 'Descrição curta de teste.',
      descricaoLonga: 'Descrição longa de teste.',
      nota: '10',
      ...alteracoes,
    };
    const form = new FormData();
    for (const [nome, valor] of Object.entries(campos)) form.append(nome, valor);
    form.append('imagem', new Blob([arquivo], { type: 'image/jpeg' }), 'capa.jpg');
    return form;
  }

  async function login(email) {
    const resposta = await fetch(`${base}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: SENHA }),
    });
    assert.equal(resposta.status, 200);
    return resposta.json();
  }

  try {

    let resposta = await fetch(`${base}/categorias`);
    assert.equal(resposta.status, 200);
    const categorias = await resposta.json();
    assert.ok(categorias.some((categoria) => categoria.identificador === 'suspense'));

    resposta = await fetch(`${base}/produtos`);
    assert.equal(resposta.status, 200);
    const inicial = (await resposta.json()).length;
    assert.ok(inicial >= 5);


    const vinicius = await login('Vinicius@gmail.com');
    assert.equal(vinicius.user.perfil, 'autor');
    assert.equal(vinicius.user.password, undefined);
    for (const email of ['Anthony@gmail.com', 'Emilli@gmail.com', 'Beatriz@gmail.com']) {
      assert.equal((await login(email)).user.perfil, 'leitor', email);
    }

    // Senha errada
    resposta = await fetch(`${base}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Vinicius@gmail.com', password: 'errada123' }),
    });
    assert.equal(resposta.status, 400);

    resposta = await fetch(`${base}/produtos`, { method: 'POST', body: formulario() });
    assert.equal(resposta.status, 401);
    assert.equal(fs.existsSync(path.join(pastaPublica, 'images', 'books', 'uploads')), false);

    const leitor = await login('Anthony@gmail.com');
    resposta = await fetch(`${base}/produtos`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${leitor.accessToken}` },
      body: formulario(),
    });
    assert.equal(resposta.status, 403);
    assert.equal(totalProdutos(), inicial);
    assert.equal(fs.existsSync(path.join(pastaPublica, 'images', 'books', 'uploads')), false);

    for (const metodo of ['PATCH', 'PUT']) {
      resposta = await fetch(`${base}/users/${leitor.user.id}`, {
        method: metodo,
        headers: { Authorization: `Bearer ${leitor.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome: 'Anthony', email: 'Anthony@gmail.com', password: SENHA, perfil: 'autor' }),
      });
      assert.equal(resposta.status, 200, metodo);
      assert.equal((await resposta.json()).perfil, 'leitor', metodo);
    }

    resposta = await fetch(`${base}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Novo', email: 'novo@example.com', password: 'senha789', perfil: 'autor' }),
    });
    assert.equal(resposta.status, 201);
    assert.equal((await resposta.json()).user.perfil, 'leitor');

    const headers = { Authorization: `Bearer ${vinicius.accessToken}` };
    resposta = await fetch(`${base}/produtos`, { method: 'POST', headers, body: formulario() });
    assert.equal(resposta.status, 201);
    const livro = await resposta.json();
    assert.equal(livro.titulo, 'Livro de Teste');
    assert.equal(livro.generoId, 1);
    assert.equal(livro.precoAvulso, 29.9);
    assert.equal(livro.incluidoNaAssinatura, undefined);
    assert.equal(livro.precoAssinatura, undefined);
    assert.equal(livro.nota, 0, 'a nota não pode ser definida pelo autor');
    assert.equal(livro.ativo, true);
    assert.equal(livro.descricaoCurta, 'Descrição curta de teste.');
    assert.match(livro.imagem, /^\/images\/books\/uploads\/[0-9a-f-]+\.jpg$/);
    assert.equal(totalProdutos(), inicial + 1);


    resposta = await fetch(`${base}${livro.imagem}`);
    assert.equal(resposta.status, 200);
    assert.deepEqual(Buffer.from(await resposta.arrayBuffer()), capa);
    resposta = await fetch(`${base}/produtos`);
    assert.equal((await resposta.json()).length, inicial + 1);

    for (const alteracao of [
      { titulo: '  ' },
      { autor: '' },
      { generoId: '999' },
      { generoId: '' },
      { precoAvulso: '' },
      { precoAvulso: 'abc' },
      { descricaoCurta: '' },
      { descricaoLonga: '' },
    ]) {
      resposta = await fetch(`${base}/produtos`, { method: 'POST', headers, body: formulario(capa, alteracao) });
      assert.equal(resposta.status, 400, JSON.stringify(alteracao));
    }

    resposta = await fetch(`${base}/produtos`, {
      method: 'POST',
      headers,
      body: formulario(Buffer.from('<html>não é imagem</html>')),
    });
    assert.equal(resposta.status, 415);

    resposta = await fetch(`${base}/produtos`, { method: 'POST', headers, body: formulario(Buffer.alloc(6 * 1024 * 1024)) });
    assert.equal(resposta.status, 413);

    const semImagem = formulario();
    semImagem.delete('imagem');
    resposta = await fetch(`${base}/produtos`, { method: 'POST', headers, body: semImagem });
    assert.equal(resposta.status, 400);

    assert.equal(totalProdutos(), inicial + 1);
    // ---- Edição: só autor; capa opcional ----
    const comToken = (usuario, extra = {}) => ({ Authorization: `Bearer ${usuario.accessToken}`, ...extra });
    const json = { 'Content-Type': 'application/json' };
    const edicao = (alteracoes = {}, arquivo) => {
      const form = formulario(arquivo ?? capa, { titulo: 'Título Editado', precoAvulso: '19.5', ...alteracoes });
      if (!arquivo) form.delete('imagem');
      return form;
    };
    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'PATCH', headers: comToken(leitor), body: edicao() });
    assert.equal(resposta.status, 403);

    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'PATCH', headers, body: edicao({ titulo: '' }) });
    assert.equal(resposta.status, 400);

    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'PATCH', headers, body: edicao() });
    assert.equal(resposta.status, 200);
    let editado = await resposta.json();
    assert.equal(editado.titulo, 'Título Editado');
    assert.equal(editado.precoAvulso, 19.5);
    assert.equal(editado.imagem, livro.imagem, 'sem arquivo novo, a capa continua a mesma');
    assert.equal(editado.nota, 0);

    const capaNova = fs.readFileSync(path.join(root, 'public', 'images', 'o-pequeno-atlas-do-silencio.jpg'));
    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'PATCH', headers, body: edicao({}, capaNova) });
    assert.equal(resposta.status, 200);
    editado = await resposta.json();
    assert.notEqual(editado.imagem, livro.imagem);
    assert.equal((await fetch(`${base}${editado.imagem}`)).status, 200);
    assert.equal((await fetch(`${base}${livro.imagem}`)).status, 404, 'a capa antiga é removida');

    resposta = await fetch(`${base}/produtos/9999`, { method: 'PATCH', headers, body: edicao() });
    assert.equal(resposta.status, 404);

    // ---- Favoritos: só leitor, cada um vê os seus ----
    resposta = await fetch(`${base}/favoritos`);
    assert.equal(resposta.status, 401);
    resposta = await fetch(`${base}/favoritos`, { method: 'POST', headers: { ...comToken(vinicius), ...json }, body: JSON.stringify({ livroId: livro.id }) });
    assert.equal(resposta.status, 403, 'autor não favorita');

    resposta = await fetch(`${base}/favoritos`, { method: 'POST', headers: { ...comToken(leitor), ...json }, body: JSON.stringify({ livroId: livro.id }) });
    assert.equal(resposta.status, 201);
    const favorito = await resposta.json();
    assert.equal(favorito.livroId, livro.id);
    assert.equal(favorito.userId, leitor.user.id);

    resposta = await fetch(`${base}/favoritos`, { method: 'POST', headers: { ...comToken(leitor), ...json }, body: JSON.stringify({ livroId: livro.id }) });
    assert.equal(resposta.status, 200, 'favoritar de novo não duplica');
    resposta = await fetch(`${base}/favoritos`, { method: 'POST', headers: { ...comToken(leitor), ...json }, body: JSON.stringify({ livroId: 9999 }) });
    assert.equal(resposta.status, 400);

    resposta = await fetch(`${base}/favoritos`, { headers: comToken(leitor) });
    assert.deepEqual((await resposta.json()).map((item) => item.livroId), [livro.id]);

    const outroLeitor = await login('Emilli@gmail.com');
    resposta = await fetch(`${base}/favoritos`, { headers: comToken(outroLeitor) });
    assert.deepEqual(await resposta.json(), [], 'um leitor não vê os favoritos do outro');
    resposta = await fetch(`${base}/favoritos/${favorito.id}`, { method: 'DELETE', headers: comToken(outroLeitor) });
    assert.equal(resposta.status, 404, 'nem remove os favoritos do outro');

    // ---- Exclusão: só autor; apaga favoritos e capa junto ----
    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'DELETE', headers: comToken(leitor) });
    assert.equal(resposta.status, 403);
    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'DELETE' });
    assert.equal(resposta.status, 401);

    // Só o autor que cadastrou o livro pode excluí-lo: um segundo autor recebe 403
    assert.equal(livro.autorId, vinicius.user.id, 'o livro nasce com o dono');
    const dadosAtuais = JSON.parse(fs.readFileSync(banco, 'utf8'));
    const intruso = { id: 99, nome: 'Outro Autor', email: 'outro@autor.com', password: hash, perfil: 'autor' };
    app.db.get('users').push(intruso).value();
    app.db.write();
    const outroAutor = await login('outro@autor.com');
    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'DELETE', headers: comToken(outroAutor) });
    assert.equal(resposta.status, 403, 'outro autor não exclui o livro');
    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'PATCH', headers: { ...comToken(outroAutor), ...json }, body: JSON.stringify({ autorId: 99 }) });
    assert.equal((await fetch(`${base}/produtos/${livro.id}`)).status, 200);
    assert.equal((await (await fetch(`${base}/produtos/${livro.id}`)).json()).autorId, vinicius.user.id, 'dono não muda pelo corpo da requisição');
    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'DELETE', headers: comToken(outroAutor) });
    assert.equal(resposta.status, 403);
    assert.ok(dadosAtuais.produtos.some((p) => p.id === livro.id));

    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'DELETE', headers });
    assert.equal(resposta.status, 200);
    assert.equal(totalProdutos(), inicial);
    assert.equal((await fetch(`${base}/produtos/${livro.id}`)).status, 404);
    assert.equal((await fetch(`${base}${editado.imagem}`)).status, 404, 'a capa enviada é apagada');
    resposta = await fetch(`${base}/favoritos`, { headers: comToken(leitor) });
    assert.deepEqual(await resposta.json(), [], 'favoritos do livro excluído somem');
    resposta = await fetch(`${base}/produtos/${livro.id}`, { method: 'DELETE', headers });
    assert.equal(resposta.status, 404);

    // Excluir um livro de exemplo não apaga a capa de exemplo do disco
    resposta = await fetch(`${base}/produtos/1`, { method: 'DELETE', headers });
    assert.equal(resposta.status, 200);

    // O /db (com os hashes das senhas) não é público
    resposta = await fetch(`${base}/db`);
    assert.equal(resposta.status, 403);
  } finally {
    servidor.closeAllConnections();
    await new Promise((resolve) => servidor.close(resolve));
    fs.rmSync(temporario, { recursive: true, force: true });
  }
});
