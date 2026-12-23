<h1 align="center">📊 Painel Gestor</h1>

<p align="center">Plataforma web de gestão para empresas de mídia exterior, centralizando operações comerciais, gestão de painéis, equipes de campo e rotinas financeiras.</p>

<p align="center">
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat&logo=react&logoColor=black" alt="React 19"/>
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat&logo=typescript&logoColor=white" alt="TypeScript"/>
  <img src="https://img.shields.io/badge/Node.js-22-339933?style=flat&logo=nodedotjs&logoColor=white" alt="Node.js 22"/>
  <img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat&logo=postgresql&logoColor=white" alt="PostgreSQL 16"/>
</p>

---

## 🎯 Visão geral

O Painel Gestor foi pensado para apoiar a operação de exibidoras de mídia exterior. A aplicação reúne informações e processos que normalmente ficam distribuídos entre planilhas, mensagens e ferramentas diferentes.

A solução contempla diferentes perfis de acesso, incluindo administração, comercial, financeiro, operação de campo e anunciantes.

## ✨ Principais módulos

| Módulo | Recursos |
|---|---|
| **Agenda e reservas** | Disponibilidade das faces, calendário por bissemana, reservas e fila de espera. |
| **Comercial e contratos** | Propostas por link com fotos e mapa, aceite sem login, aprovações, pedidos de inserção (PI), aditivos, produção à parte, renovações e documentos. |
| **Gestão de painéis** | Cadastro de pontos e faces, características, preços, licenças e ocupação. |
| **Operação de campo** | Roteiros que abrem sem internet, ordens de serviço, registro fotográfico, conferência de localização e exibições do LED. |
| **Financeiro** | Lançamentos, cobranças, PIX, conciliação e emissão de NFS-e por integração. |
| **Clientes e portal** | Gestão de anunciantes e acesso externo para acompanhamento de campanhas. |
| **Relatórios e administração** | Indicadores, exportações, usuários, permissões, auditoria e configurações. |

## 🏗️ Arquitetura e tecnologias

| Camada | Tecnologias |
|---|---|
| Frontend | React 19, Vite e TypeScript |
| Backend | Node.js 22, Express 5 e TypeScript |
| Banco de dados | PostgreSQL 16 |
| Acesso a dados | SQL parametrizado com driver pg |
| Validação | Zod |
| Mapas | Leaflet e OpenStreetMap |
| Infraestrutura | Docker e Docker Compose |

Estrutura principal:

- `web/` — interface e páginas.
- `server/` — API, regras de negócio, integrações e testes.
- `shared/` — regras compartilhadas entre frontend e backend.

## ⚙️ Executar localmente

**Pré-requisitos:** Node.js 20 ou superior, Docker e Docker Compose.

```bash
npm install
cp .env.example server/.env
npm run db:up
npm run db:migrate
npm run db:seed
npm run dev
```

A API fica disponível em `http://localhost:3000` e o frontend em `http://localhost:5173`.

O seed é opcional e carrega dados demonstrativos. Configure as variáveis de ambiente antes de utilizar integrações externas.

### Verificações

```bash
npm run typecheck
npm test
npm run build
```

## 🔌 Integrações

O projeto possui pontos de integração para Resend (e-mail), armazenamento compatível com S3, Sentry (monitoramento), Z-API (WhatsApp), Focus NFe (notas fiscais) e Leaflet/OpenStreetMap (mapas). Algumas integrações possuem modo simulado para desenvolvimento.

Consulte `.env.example` e a documentação em `docs/` para detalhes de configuração e publicação.

## 🔐 Segurança e organização

- Autenticação JWT em cookie `httpOnly`.
- Controle de acesso por perfil.
- Separação de dados por empresa.
- Consultas SQL parametrizadas e validação de entradas.
- Auditoria e exclusão lógica de registros.

---

<p align="center">Desenvolvido por <a href="https://github.com/millanzz">Gustavo Millan</a></p>
