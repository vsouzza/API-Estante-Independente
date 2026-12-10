const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const jsonServer = require('json-server');
const auth = require('json-server-auth');
const multer = require('multer');
const permissoes = require('./routes.json');

const pastaPublica = process.env.PUBLIC_DIR || path.join(__dirname, 'public');
const arquivoBanco = process.env.DB_FILE || path.join(__dirname, 'db.json');
const pastaUploads = path.join(pastaPublica, 'images', 'books', 'uploads');

const app = jsonServer.create();
const router = jsonServer.router(arquivoBanco);
app.db = router.db;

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

function lerGeneroIds(valor) {
  if (valor === undefined) throw new Error('Informe generoIds como uma lista de IDs.');
  let ids;
  try {
    ids = Array.isArray(valor) ? valor.map(Number) : JSON.parse(valor);
  } catch {
    throw new Error('generoIds deve ser um array JSON, por exemplo [1,5].');
  }
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isInteger(id) && id > 0)) {
    throw new Error('generoIds deve conter pelo menos um ID numérico.');
  }
  const existentes = new Set(app.db.get('generos').map('id').value());
  if (ids.some((id) => !existentes.has(id))) throw new Error('generoIds contém um gênero inexistente.');
  return [...new Set(ids)];
}

function lerLivro(campos) {
  const titulo = campos.titulo?.trim();
  const autor = campos.autor?.trim();
  const descricaoCurta = campos.descricaoCurta?.trim();
  const descricaoLonga = campos.descricaoLonga?.trim();
  const preco = Number(campos.preco);
  if (!titulo || !autor || !descricaoCurta || !descricaoLonga) {
    throw new Error('Informe titulo, autor, descricaoCurta e descricaoLonga.');
  }
  if (campos.preco === undefined || campos.preco === '' || !Number.isFinite(preco) || preco < 0) {
    throw new Error('preco deve ser um número maior ou igual a zero.');
  }
  if (campos.ativo !== 'true' && campos.ativo !== 'false') {
    throw new Error('ativo deve ser true ou false.');
  }
  return {
    titulo,
    autor,
    descricaoCurta,
    descricaoLonga,
    preco,
    ativo: campos.ativo === 'true',
    generoIds: lerGeneroIds(campos.generoIds),
  };
}

app.use(jsonServer.defaults({ static: pastaPublica, bodyParser: true }));
app.use(auth.rewriter(permissoes));
app.use(auth);

// O guard 664 já verificou o token antes de processar ou gravar o arquivo.
app.post('/livros', (req, res, next) => {
  if (!req.is('multipart/form-data')) return next();

  upload.single('imagem')(req, res, async (erroUpload) => {
    if (erroUpload) {
      const status = erroUpload.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ erro: erroUpload.code === 'LIMIT_FILE_SIZE' ? 'A imagem deve ter no máximo 5 MB.' : erroUpload.message });
    }
    if (!req.file) return res.status(400).json({ erro: 'Envie um arquivo no campo imagem.' });

    const extensao = extensaoDaImagem(req.file.buffer);
    if (!extensao) return res.status(415).json({ erro: 'Envie uma imagem PNG, JPEG, WebP ou GIF válida.' });

    let dados;
    try {
      dados = lerLivro(req.body);
    } catch (erro) {
      return res.status(400).json({ erro: erro.message });
    }

    const nomeArquivo = `${crypto.randomUUID()}.${extensao}`;
    const destino = path.join(pastaUploads, nomeArquivo);
    let arquivoGravado = false;
    let livroCriado;
    try {
      await fs.mkdir(pastaUploads, { recursive: true });
      await fs.writeFile(destino, req.file.buffer, { flag: 'wx' });
      arquivoGravado = true;
      livroCriado = app.db.get('livros').insert({
        ...dados,
        imagem: `/images/books/uploads/${nomeArquivo}`,
      }).value();
      app.db.write();
      return res.status(201).json(livroCriado);
    } catch (erro) {
      if (livroCriado) app.db.get('livros').removeById(livroCriado.id).value();
      if (arquivoGravado) await fs.rm(destino, { force: true }).catch(() => {});
      return res.status(500).json({ erro: 'Não foi possível salvar o livro e a imagem.' });
    }
  });
});

app.use(router);

if (require.main === module) {
  const porta = Number(process.env.PORT || 3000);
  app.listen(porta, () => console.log(`API disponível em http://localhost:${porta}`));
}

module.exports = app;