const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const jsonServer = require('json-server');
const auth = require('json-server-auth');
const jwt = require('jsonwebtoken');
const { JWT_SECRET_KEY } = require('json-server-auth/dist/constants');
const multer = require('multer');
const permissoes = require('./routes.json');

const pastaPublica = process.env.PUBLIC_DIR || path.join(__dirname, 'public');
const arquivoBanco = process.env.DB_FILE || path.join(__dirname, 'db.json');
const prefixoUploads = '/images/books/uploads/';
const pastaUploads = path.join(pastaPublica, 'images', 'books', 'uploads');

const PERFIL_PADRAO = 'leitor';
const PERFIL_AUTOR = 'autor';

const app = jsonServer.create();
const router = jsonServer.router(arquivoBanco);
app.db = router.db;

if (!app.db.has('favoritos').value()) app.db.set('favoritos', []).write();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 20, parts: 21 },
});

function extensaoDaImagem(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpg';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6))) return 'gif';
  return null;
}

function texto(valor, nome, maximo) {
  const limpo = typeof valor === 'string' ? valor.trim() : '';
  if (!limpo) throw new Error(`Informe ${nome}.`);
  if (limpo.length > maximo) throw new Error(`${nome} deve ter no máximo ${maximo} caracteres.`);
  return limpo;
}

// Valida os campos de texto/número do livro (usado ao cadastrar e ao editar).
function lerLivro(campos) {
  const titulo = texto(campos.titulo, 'titulo', 150);
  const autor = texto(campos.autor, 'autor', 100);
  const descricaoCurta = texto(campos.descricaoCurta, 'descricaoCurta', 400);
  const descricaoLonga = texto(campos.descricaoLonga, 'descricaoLonga', 3000);

  const generoId = Number(campos.generoId);
  if (campos.generoId === undefined || campos.generoId === '' || !Number.isInteger(generoId)) {
    throw new Error('Informe generoId com o ID de um gênero.');
  }
  if (!app.db.get('categorias').getById(generoId).value()) {
    throw new Error('generoId contém um gênero inexistente.');
  }

  const precoAvulso = Number(campos.precoAvulso);
  if (campos.precoAvulso === undefined || campos.precoAvulso === '' || !Number.isFinite(precoAvulso) || precoAvulso < 0) {
    throw new Error('precoAvulso deve ser um número maior ou igual a zero.');
  }

  return { titulo, autor, generoId, precoAvulso, descricaoCurta, descricaoLonga };
}

// Grava a imagem enviada em public/images/books/uploads e devolve o caminho público.
async function salvarImagem(arquivo) {
  const extensao = extensaoDaImagem(arquivo.buffer);
  if (!extensao) {
    const erro = new Error('Envie uma imagem PNG, JPEG, WebP ou GIF válida.');
    erro.status = 415;
    throw erro;
  }
  const nomeArquivo = `${crypto.randomUUID()}.${extensao}`;
  await fs.mkdir(pastaUploads, { recursive: true });
  await fs.writeFile(path.join(pastaUploads, nomeArquivo), arquivo.buffer, { flag: 'wx' });
  return `${prefixoUploads}${nomeArquivo}`;
}

// Só apaga arquivos enviados pelo formulário; as capas de exemplo nunca são removidas.
async function removerImagemEnviada(caminhoPublico) {
  if (typeof caminhoPublico !== 'string' || !caminhoPublico.startsWith(prefixoUploads)) return;
  const nome = path.basename(caminhoPublico);
  await fs.rm(path.join(pastaUploads, nome), { force: true }).catch(() => {});
}

function receberFormulario(req, res, next) {
  upload.single('imagem')(req, res, (erro) => {
    if (!erro) return next();
    const grande = erro.code === 'LIMIT_FILE_SIZE';
    res.status(grande ? 413 : 400).json({ erro: grande ? 'A imagem deve ter no máximo 5 MB.' : erro.message });
  });
}

function usuarioDoToken(req) {
  return app.db.get('users').getById(req.claims?.sub).value();
}

// Leitura do token para as rotas que tratamos por conta própria (favoritos).
function usuarioLogado(req) {
  const [esquema, token] = (req.headers.authorization || '').split(' ');
  if (esquema !== 'Bearer' || !token) return null;
  try {
    const { sub } = jwt.verify(token, JWT_SECRET_KEY);
    return app.db.get('users').getById(sub).value() || null;
  } catch {
    return null;
  }
}

app.use(jsonServer.defaults({ static: pastaPublica, bodyParser: true }));

// O /db devolveria o banco inteiro, inclusive os hashes das senhas.
app.use('/db', (req, res) => res.status(403).json({ erro: 'Acesso negado.' }));

// O campo "perfil" (leitor ou autor) só pode ser definido por quem administra o db.json.
// Contas novas sempre nascem como leitor, e ninguém promove a si mesmo via PUT/PATCH.
app.use((req, res, next) => {
  const corpo = req.body && typeof req.body === 'object' ? req.body : null;
  if (!corpo) return next();

  if (req.method === 'POST' && ['/register', '/signup', '/users'].includes(req.path)) {
    corpo.perfil = PERFIL_PADRAO;
  } else if (['PUT', 'PATCH'].includes(req.method)) {
    const [, recurso, id] = req.path.split('/');
    if (recurso === 'users') {
      const atual = id ? app.db.get('users').getById(id).value() : null;
      if (req.method === 'PATCH') delete corpo.perfil;
      else corpo.perfil = atual?.perfil ?? PERFIL_PADRAO;
    }
  }
  next();
});

// Favoritos: cada leitor vê e altera apenas os seus. Autores não favoritam livros.
app.use('/favoritos', (req, res) => {
  const usuario = usuarioLogado(req);
  if (!usuario) return res.status(401).json({ erro: 'Faça login para usar os favoritos.' });

  const favoritos = app.db.get('favoritos');
  const [, id] = req.path.split('/');

  if (req.method === 'GET' && !id) {
    return res.json(favoritos.filter({ userId: usuario.id }).value());
  }

  if (usuario.perfil === PERFIL_AUTOR) {
    return res.status(403).json({ erro: 'Apenas leitores podem favoritar livros.' });
  }

  if (req.method === 'POST' && !id) {
    const livroId = Number(req.body?.livroId);
    const livro = Number.isInteger(livroId) ? app.db.get('produtos').getById(livroId).value() : null;
    if (!livro || livro.ativo === false) return res.status(400).json({ erro: 'Livro inexistente.' });

    const existente = favoritos.find({ userId: usuario.id, livroId }).value();
    if (existente) return res.status(200).json(existente);

    const criado = favoritos.insert({ userId: usuario.id, livroId }).value();
    app.db.write();
    return res.status(201).json(criado);
  }

  if (req.method === 'DELETE' && id) {
    const favorito = favoritos.getById(id).value();
    if (!favorito || favorito.userId !== usuario.id) return res.status(404).json({ erro: 'Favorito não encontrado.' });
    favoritos.removeById(favorito.id).value();
    app.db.write();
    return res.status(200).json({});
  }

  return res.status(405).json({ erro: 'Operação não permitida.' });
});

app.use(auth.rewriter(permissoes));
app.use(auth);

// A partir daqui o guard 664 já validou o token (req.claims) em qualquer escrita.
// Só autores podem cadastrar, alterar ou excluir livros.
app.use('/produtos', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (usuarioDoToken(req)?.perfil !== PERFIL_AUTOR) {
    return res.status(403).json({ erro: 'Apenas autores podem cadastrar, editar ou excluir livros.' });
  }
  // Quem é o dono do livro nunca vem do corpo da requisição (também vale para JSON puro).
  if (req.body && !req.is('multipart/form-data')) {
    const existente = app.db.get('produtos').getById(req.params?.id ?? req.url.split('/')[1]).value();
    delete req.body.autorId;
    if (req.method === 'POST') req.body.autorId = usuarioDoToken(req).id;
    else if (existente?.autorId !== undefined) req.body.autorId = existente.autorId;
  }
  next();
});

// Cadastro (multipart): todos os campos e a imagem são obrigatórios.
app.post('/produtos', (req, res, next) => {
  if (!req.is('multipart/form-data')) return next();

  receberFormulario(req, res, async () => {
    if (!req.file) return res.status(400).json({ erro: 'Envie um arquivo no campo imagem.' });

    let dados;
    try {
      dados = lerLivro(req.body);
    } catch (erro) {
      return res.status(400).json({ erro: erro.message });
    }

    let imagem;
    let livroCriado;
    try {
      imagem = await salvarImagem(req.file);
      const { descricaoCurta, descricaoLonga, ...inicio } = dados;
      // A nota nasce em 0: ela não pode ser definida por quem cadastra o livro.
      livroCriado = app.db.get('produtos').insert({
        ...inicio,
        nota: 0,
        autorId: usuarioDoToken(req).id,
        imagem,
        ativo: req.body.ativo !== 'false',
        descricaoCurta,
        descricaoLonga,
      }).value();
      app.db.write();
      return res.status(201).json(livroCriado);
    } catch (erro) {
      if (livroCriado) app.db.get('produtos').removeById(livroCriado.id).value();
      await removerImagemEnviada(imagem);
      if (erro.status) return res.status(erro.status).json({ erro: erro.message });
      return res.status(500).json({ erro: 'Não foi possível salvar o livro e a imagem.' });
    }
  });
});

// Edição (multipart): os campos são obrigatórios; a imagem só é enviada para trocar a capa.
app.patch('/produtos/:id', (req, res, next) => {
  if (!req.is('multipart/form-data')) return next();

  receberFormulario(req, res, async () => {
    const livro = app.db.get('produtos').getById(req.params.id).value();
    if (!livro) return res.status(404).json({ erro: 'Livro não encontrado.' });

    let dados;
    try {
      dados = lerLivro(req.body);
    } catch (erro) {
      return res.status(400).json({ erro: erro.message });
    }

    // O assign abaixo altera o próprio objeto do banco, então guardamos a capa antiga antes.
    const imagemAntiga = livro.imagem;
    let novaImagem;
    try {
      if (req.file) novaImagem = await salvarImagem(req.file);
      const atualizado = app.db.get('produtos').getById(livro.id)
        .assign({ ...dados, ...(novaImagem ? { imagem: novaImagem } : {}) })
        .value();
      app.db.write();
      if (novaImagem) await removerImagemEnviada(imagemAntiga);
      return res.status(200).json(atualizado);
    } catch (erro) {
      await removerImagemEnviada(novaImagem);
      if (erro.status) return res.status(erro.status).json({ erro: erro.message });
      return res.status(500).json({ erro: 'Não foi possível salvar as alterações.' });
    }
  });
});

// Exclusão: remove o livro, as avaliações e os favoritos dele e a capa enviada pelo formulário.
app.delete('/produtos/:id', async (req, res) => {
  const livro = app.db.get('produtos').getById(req.params.id).value();
  if (!livro) return res.status(404).json({ erro: 'Livro não encontrado.' });
  if (livro.autorId !== usuarioDoToken(req).id) {
    return res.status(403).json({ erro: 'Você só pode excluir os livros que você cadastrou.' });
  }

  app.db.get('avaliacoes').remove({ livroId: livro.id }).value();
  app.db.get('favoritos').remove({ livroId: livro.id }).value();
  app.db.get('produtos').removeById(livro.id).value();
  app.db.write();
  await removerImagemEnviada(livro.imagem);
  return res.status(200).json({});
});

app.use(router);

if (require.main === module) {
  const porta = Number(process.env.PORT || 3000);
  app.listen(porta, () => console.log(`API disponível em http://localhost:${porta}`));
}

module.exports = app;
