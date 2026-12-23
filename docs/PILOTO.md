# O que mudou para o piloto

## Regras de negócio
- **Proposta e opção têm o mesmo prazo.** A proposta segura as faces enquanto vale. Aceita ou aprovada, segura até o PI.
- **Opção vencida trava o contrato.** Não dá para aprovar nem emitir PI sem reativar ou tirar a face.
- **Só o PI (ou o aditivo) confirma uma face.** Depois do PI, a face muda por "Trocar face", aditivo ou cancelamento.
- **O aceite vale para o que foi aceito.** Se valor, faces, produção ou condições mudam, o cliente precisa aceitar de novo.
- **Colagem termina com foto conferida.** No local (até 150 m, mais a imprecisão do GPS) aprova sozinha; senão, o administrador ou o comercial confere.
- **Produção é cobrada à parte** e não entra na comissão nem no desconto.
- **Preço por mês:** meses cheios contados da data de início; dias que sobram, na proporção de 30.

## Tour pelo sistema
No primeiro acesso, cada perfil recebe um convite para conhecer as suas áreas. Quem já viu ou dispensou encontra o tour em "Conhecer o sistema", no menu. Os textos e os elementos destacados ficam em `web/src/ui/tourPassos.ts`: ao mudar uma tela, confira o passo dela.

## Endereços novos da API
| Endereço | Para quê |
|---|---|
| `POST /api/contratos/:id/link` · `/reativar` · `/aditivo` · `/pi-agencia` | Link da proposta, opções vencidas, aditivo, PI da agência |
| `GET /api/publico/propostas/:token` · `/aceitar` · `/recusar` · `/pdf` | Proposta sem login |
| `POST /api/campo/fotos/:id/conferir` | Conferência de foto |
| `POST /api/exibicoes/importar` | Relatório do player de LED |
| `POST /api/importacao/{paineis,clientes,contratos,parcelas}` | Planilhas (`?simular=1` só confere) |
| `GET /api/empresa/backup` · `POST /api/empresa/restaurar` | Cópia completa e restauração |
| `POST /api/webhooks/asaas` | Pagamento da assinatura |
