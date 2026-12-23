import type { Area, Recurso } from '@shared';

export interface Passo {
  /** Área mostrada no topo do cartão. */
  area: string;
  rota?: string;
  /** Seletores do elemento destacado; vale o primeiro que estiver visível. */
  alvo?: string[];
  titulo: string;
  texto: string;
  /** Só aparece para quem edita este recurso. */
  se?: Recurso;
}
export interface AreaTour { area: Area; nome: string; resumo: string; passos: Passo[] }

const secao = (id: string) => `section[aria-labelledby="${id}"]`;
const CAB = '.quadro .cab';
const PRIMEIRA = ['.quadro .tabela-wrap', '.quadro .miolo .vazio', CAB];

const area = (a: Area, nome: string, rota: string, resumo: string, passos: Omit<Passo, 'area'>[]): AreaTour =>
  ({ area: a, nome, resumo, passos: passos.map((p) => ({ rota, ...p, area: nome })) });

/** O primeiro passo de cada área forma o tour geral; os outros aparecem em "Ver mais desta área". */
export const AREAS: AreaTour[] = [
  area('inicio', 'Início', '/', 'O que precisa de você hoje', [
    { alvo: [secao('h-acoes'), CAB], titulo: 'Comece o dia por aqui', texto: 'As pendências aparecem em ordem de urgência: aprovações, material atrasado, cobranças e licenças. O botão de cada linha leva direto para resolver.' },
    { alvo: ['.quadro .grade-kpi'], titulo: 'A operação em números', texto: 'Quanto está vendido nesta bissemana, o total do ano e o que há para receber. O que está atrasado fica em vermelho.' },
    { alvo: [secao('h-occ')], titulo: 'Onde ainda há espaço', texto: 'A ocupação das próximas bissemanas mostra em que período vale reforçar a venda.' },
  ]),
  area('agenda', 'Agenda', '/agenda', 'Quais faces estão livres e quando', [
    { alvo: ['.quadro .fita', CAB], titulo: 'Cada linha é uma face, cada coluna é uma bissemana', texto: 'Azul cheio é face confirmada. Contorno azul é opção, que segura a face até o prazo vencer. Clique num bloco para ver a reserva.' },
    { alvo: ['.quadro .cab .seg'], titulo: 'Linha do tempo ou mapa', texto: 'O mapa mostra os mesmos painéis por localização, bom para montar uma campanha por região.' },
    { alvo: ['.quadro .chip-filtro'], titulo: 'Encontre o que está livre', texto: 'Mude o período e filtre por cidade ou formato. "Só livres" esconde as faces ocupadas.' },
    { alvo: ['.quadro .cab .btn-pri'], titulo: 'Reserve várias faces de uma vez', texto: 'Escolha o cliente, o período e as faces. O sistema calcula o preço e avisa se alguma já estiver ocupada.', se: 'reservas' },
  ]),
  area('contratos', 'Vendas', '/contratos', 'Da proposta ao pedido de inserção (PI)', [
    { alvo: PRIMEIRA, titulo: 'Toda venda passa por aqui', texto: 'O caminho é proposta, aprovação, PI e encerramento. Ao abrir um contrato, o sistema indica qual é o próximo passo.' },
    { alvo: ['.quadro .abas'], titulo: 'Separadas por fase', texto: 'Veja o que está em negociação, o que está ativo e o que já encerrou.' },
    { alvo: [CAB], titulo: 'O cliente aceita por um link', texto: 'Dentro do contrato, envie a proposta por WhatsApp. O cliente vê fotos, mapa e valores e aceita sem criar conta.', se: 'contratos' },
  ]),
  area('artes', 'Material', '/artes', 'Arte, gráfica e entrega', [
    { alvo: PRIMEIRA, titulo: 'A arte chega antes da colagem', texto: 'Acompanhe a aprovação da arte, a gráfica e a entrega de cada campanha. O que ameaça atrasar a colagem fica marcado.' },
    { alvo: ['.quadro .miolo .seg'], titulo: 'Pendentes primeiro', texto: 'A lista abre só com o que falta resolver. O cliente também pode enviar a arte pelo portal dele.' },
  ]),
  area('campo', 'Campo', '/campo', 'Colagem, manutenção e fotos', [
    { alvo: [secao('h-next'), secao('h-rot'), CAB], titulo: 'O roteiro da equipe na rua', texto: 'Mostra a próxima parada, abre a rota e registra a foto. No celular, o roteiro abre sem internet e as fotos sobem depois.' },
    { alvo: ['.quadro .abas'], titulo: 'Ordens, fotos e LED', texto: 'As outras abas trazem todas as ordens de serviço, as fotos enviadas e o relatório de exibições dos painéis de LED.' },
    { alvo: [secao('h-rot'), CAB], titulo: 'A foto comprova o serviço', texto: 'Tirada perto do painel, ela é aprovada sozinha. Longe ou sem localização, espera a conferência do escritório antes de o cliente ver.' },
  ]),
  area('dinheiro', 'Dinheiro', '/dinheiro', 'Recebimentos, cobrança, despesas e notas', [
    { alvo: ['.quadro .miolo .card', CAB], titulo: 'O caixa num só lugar', texto: 'O que entra, o que está atrasado e o que há para pagar nos próximos 30 dias.' },
    { rota: '/dinheiro?aba=cobrar', alvo: ['.quadro .miolo .card', '.quadro .abas'], titulo: 'Cobrança pronta para enviar', texto: 'O sistema separa quem precisa ser lembrado hoje, com a mensagem e o código PIX prontos.' },
    { alvo: ['.quadro .abas'], titulo: 'Despesas, notas e conciliação', texto: 'Aluguel de terreno e outras contas fixas ficam em Despesas fixas. Em Conciliação, o extrato do banco dá baixa nas parcelas.' },
  ]),
  area('paineis', 'Painéis', '/paineis', 'Seus pontos, faces, preços e licenças', [
    { alvo: PRIMEIRA, titulo: 'Ponto é o local, face é o que se vende', texto: 'Um ponto pode ter várias faces. Cada face tem formato, preço por bissemana ou por mês e situação.' },
    { alvo: ['.quadro .abas'], titulo: 'Licenças e fotos do ponto', texto: 'Em Pontos e licenças ficam o endereço, o vencimento da licença e a foto que aparece na proposta.' },
  ]),
  area('clientes', 'Clientes', '/clientes', 'Anunciantes e agências', [
    { alvo: PRIMEIRA, titulo: 'Quem anuncia com você', texto: 'Contatos, documentos e histórico de contratos. Clique num cliente para abrir a ficha.' },
    { alvo: [CAB], titulo: 'Acesso ao portal', texto: 'Pela ficha, convide o cliente para o portal. Ele acompanha as próprias campanhas, as fotos e os pagamentos.', se: 'clientes' },
  ]),
  area('relatorios', 'Relatórios', '/relatorios', 'Ocupação, vendas e preço praticado', [
    { alvo: ['.quadro .miolo .card', CAB], titulo: 'O que vende e o que fica parado', texto: 'Ocupação por mês, por cidade e por formato, incluindo o que já está vendido para os próximos meses.' },
    { alvo: ['.quadro .abas'], titulo: 'Outras visões', texto: 'Compare vendedores e o desconto dado em cada contrato.' },
    { alvo: ['.quadro .cab .wrap', CAB], titulo: 'Leve para a planilha', texto: 'Qualquer relatório sai em Excel ou CSV.' },
  ]),
  area('usuarios', 'Usuários', '/usuarios', 'Quem acessa e o que cada um vê', [
    { alvo: ['.quadro .grade-kpi', CAB], titulo: 'Cada pessoa vê só o que precisa', texto: 'O perfil define as áreas do menu e o que dá para alterar. O comercial vende, o financeiro cobra e a operação cuida do campo.' },
    { alvo: ['.quadro .cab .btn-pri'], titulo: 'Convide a equipe', texto: 'Informe o nome, escolha o perfil e envie o link. O convite vale por 7 dias.' },
  ]),
  area('config', 'Configurações', '/config', 'Regras, integrações, importação e plano', [
    { alvo: ['.quadro .abas', CAB], titulo: 'O sistema com as suas regras', texto: 'Dados da empresa, limite de desconto, comissão, chave PIX, mensagens de cobrança e calendário de bissemanas.' },
    { rota: '/config?aba=importar', alvo: ['.quadro .miolo section', '.quadro .abas'], titulo: 'Traga o que você já tem', texto: 'Importe faces, clientes, contratos em andamento e parcelas por planilha. "Conferir" mostra o resultado antes de gravar.' },
    { rota: '/config?aba=conta', alvo: ['.quadro .miolo section', '.quadro .abas'], titulo: 'Seus dados são seus', texto: 'Baixe uma cópia completa, com as fotos, quando quiser.' },
  ]),
  area('auditoria', 'Auditoria', '/auditoria', 'Quem fez o quê, e a lixeira', [
    { alvo: PRIMEIRA, titulo: 'Quem mudou o quê', texto: 'Cada alteração fica registrada com a pessoa e a data. Filtre por contratos, reservas, financeiro e outros.' },
    { alvo: ['.quadro .abas'], titulo: 'Excluiu sem querer?', texto: 'O que foi excluído vai para a Lixeira e pode ser restaurado.' },
  ]),
];

export const MENU: Passo = {
  area: 'Menu', alvo: ['.lado nav', '.topo-movel'], titulo: 'Tudo começa pelo menu',
  texto: 'As áreas seguem o caminho da venda: reservar, vender, preparar o material, colar e receber. Você vê só as áreas do seu perfil.',
};
export const FIM = (admin: boolean): Passo => ({
  area: 'Pronto', alvo: ['.lado .tour-abrir'], titulo: 'É isso. Bom trabalho!',
  texto: `Para rever uma área, use "Conhecer o sistema", no menu.${admin ? ' Para começar com os seus dados, vá em Configurações, na aba Importar.' : ''}`,
});

export const PORTAL: Passo[] = [
  { area: 'Fotos', alvo: ['section[aria-label="Fotos dos painéis"]'], titulo: 'A prova de que está no ar', texto: 'As fotos são tiradas pela equipe no painel e conferidas antes de aparecer aqui. O relatório em PDF reúne todas.' },
  { area: 'Artes', alvo: [secao('h-artes')], titulo: 'Envie e aprove a arte', texto: 'Mande o arquivo por aqui em imagem, PDF ou vídeo, aprove a versão final ou peça um ajuste.' },
  { area: 'Campanhas', alvo: [secao('h-camp')], titulo: 'Suas campanhas', texto: 'Veja o período e a situação de cada campanha. Quando houver uma proposta esperando você, é aqui que você aceita.' },
  { area: 'Pagamentos', alvo: ['nav[aria-label="Portal"]'], titulo: 'Parcelas e PIX', texto: 'Em Pagamentos ficam as parcelas em aberto, com o código PIX, e as que já foram pagas.' },
];
