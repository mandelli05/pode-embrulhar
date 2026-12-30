# Pix de mentira

O único jeito de pagar na loja de exemplo. Ele existe para a compra ter fim, e só.

- Não cobra nada, não fala com banco nenhum e não gera código Pix de verdade.
- Aceita qualquer texto como credencial.
- No protocolo ACP, ele aparece em `capabilities.payment.handlers` com o id `pix_de_mentira`.

Para fechar uma sessão:

```json
{
  "payment_data": {
    "handler_id": "pix_de_mentira",
    "instrument": { "type": "pix_de_mentira", "credential": { "type": "nenhuma", "token": "qualquer-texto" } }
  }
}
```

`config.json` e `instrumento.json`, nesta pasta, são os esquemas que o protocolo pede para cada forma de pagar.
