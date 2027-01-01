# Instalar com Docker (servidor na nuvem)

Sobe o banco, a API, o painel com HTTPS e o backup diário de uma vez. Para instalar peça por peça, sem Docker, ou no
computador do escritório, use o [INSTALAR.md](INSTALAR.md).

## O que você precisa

- **Um servidor Linux** (VPS) com 2 GB de memória ou mais, as portas 80 e 443 livres e o
  [Docker com o Compose](https://docs.docker.com/engine/install/).
- **Um endereço**, como `painel.seuescritorio.com.br`, com um registro `A` apontando para o IP do servidor. Sem isso o
  certificado HTTPS não sai.
- **Um cofre de senhas** fora do servidor, para as chaves.

## 1. Baixe e prepare

```sh
git clone https://github.com/CarlosHConde/rito.git
cd rito
./docker/preparar.sh painel.seuescritorio.com.br
```

O comando cria o arquivo `.env` com senhas geradas na hora e mostra três coisas:

- a **chave do backup**: sem ela, nenhum backup abre;
- a **chave dos segredos**: sem ela, as senhas de tribunais, as chaves de API e as duas etapas guardadas não abrem;
- o **código de instalação**: o painel pede na criação da primeira conta, para ninguém chegar antes de você.

Guarde as duas chaves no cofre **antes** de continuar.

## 2. Ligue

```sh
docker compose up -d --build
docker compose ps        # banco e api precisam aparecer como "healthy"
```

Abra o endereço no navegador, digite o código de instalação e crie a conta. Em seguida, em **Configurações › Minha
conta**, ligue a verificação em duas etapas.

## 3. E-mail do resumo diário

Preencha no `.env` e rode `docker compose up -d`:

```sh
SMTP_HOST=smtp.gmail.com
SMTP_PORTA=587
SMTP_USUARIO=avisos@seuescritorio.com.br
SMTP_SENHA=senha-de-app
SMTP_REMETENTE="Rito <avisos@seuescritorio.com.br>"
```

No Google Workspace e no Gmail é preciso uma **senha de app**, não a senha da conta. Cada pessoa liga o resumo em
**Configurações › Minha conta** e pode mandar um de teste na hora.

## 4. Backup

Um backup cifrado é feito todo dia às 3h e fica 14 dias no servidor (`BACKUP_HORA` e `BACKUP_DIAS` no `.env`). Se o servidor
se perder, esses arquivos vão junto. Por isso, configure uma cópia para fora:

```sh
docker compose run --rm backup rclone --config /backups/rclone.conf config   # crie um destino, ex.: "drive"
# no .env:  BACKUP_REMOTO=drive:Rito
docker compose up -d
docker compose exec backup rito-backup agora      # faz um agora e mostra se a cópia foi enviada
```

O responsável recebe um aviso no resumo por e-mail quando o backup para.

**Teste a restauração** uma vez antes de confiar nela, e de novo de tempos em tempos.

### Restaurar

Em um servidor novo, com o mesmo `RITO_CHAVE_BACKUP` e o mesmo `RITO_CHAVE_SEGREDOS` no `.env`. O banco e a pasta de
documentos precisam estar vazios, então **não ligue a API antes**. O arquivo precisa estar legível (`chmod 644`): ele é
cifrado, e o Rito roda sem ser administrador.

```sh
docker compose up -d banco
docker compose run --rm --no-deps -v "$PWD/rito-2027-01-31.ritobkp:/tmp/b.ritobkp:ro" \
  api node scripts/restaurar.js /tmp/b.ritobkp
docker compose up -d
```

## Atualizar

```sh
docker compose exec backup rito-backup agora
git pull
docker compose up -d --build      # as migrações novas rodam ao subir
```

## Alguém perdeu o celular das duas etapas

1. Use um dos 10 códigos de reserva no lugar do código do aplicativo.
2. Sem eles, o responsável destrava em **Escritório › Equipe**.
3. Se foi o próprio responsável, no servidor:
   `docker compose exec api node scripts/duas-etapas-desligar.js email@escritorio.com.br`

## Deu problema?

- **O endereço não abre ou o certificado falha:** `docker compose logs web`. Quase sempre é o registro `A` ou a porta 80.
- **A API não fica "healthy":** `docker compose logs api`.
- **O backup falhou:** `docker compose logs backup`.
