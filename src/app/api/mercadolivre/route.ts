import { NextResponse } from "next/server";
import { z } from "zod";
import {
  desconectarOAuthML,
  estadoOAuthPublicoML,
  iniciarAutorizacaoML,
  salvarConfigAppML,
} from "@/lib/radar/ml-oauth";
import { importarLinkOficialML, listarPendentesLinkML, validarGateApiML } from "@/lib/radar/ml-api";

export const dynamic = "force-dynamic";

const postSchema = z.discriminatedUnion("acao", [
  z.object({
    acao: z.literal("salvar_credenciais"),
    clientId: z.string().trim().min(5).max(30),
    clientSecret: z.string().max(256).optional(),
    redirectUri: z.string().max(500).optional(),
  }),
  z.object({
    acao: z.literal("iniciar_oauth"),
  }),
  z.object({
    acao: z.literal("validar_gate"),
    termoTeste: z.string().trim().min(2).max(60).optional(),
  }),
  z.object({
    acao: z.literal("importar_link"),
    chaveProduto: z.string().min(5).max(1000),
    urlAfiliado: z.string().url().max(1000),
    origemDeclarada: z.literal("portal_afiliados_ml"),
  }),
  z.object({
    acao: z.literal("desconectar"),
  }),
]);

export async function GET() {
  return NextResponse.json({
    ...estadoOAuthPublicoML(),
    pendentesLink: listarPendentesLinkML(),
  });
}

export async function POST(req: Request) {
  try {
    const body = postSchema.parse(await req.json());
    switch (body.acao) {
      case "salvar_credenciais": {
        salvarConfigAppML({
          clientId: body.clientId,
          clientSecret: body.clientSecret,
          redirectUri: body.redirectUri,
        });
        return NextResponse.json({
          ...estadoOAuthPublicoML(),
          pendentesLink: listarPendentesLinkML(),
        });
      }
      case "iniciar_oauth": {
        const auth = iniciarAutorizacaoML();
        return NextResponse.json({
          ...estadoOAuthPublicoML(),
          autorizacaoUrl: auth.url,
          autorizacaoExpiraEm: auth.expiraEm,
        });
      }
      case "validar_gate": {
        const gate = await validarGateApiML(body.termoTeste || "basquete");
        return NextResponse.json({
          ...estadoOAuthPublicoML(),
          gate,
          pendentesLink: listarPendentesLinkML(),
        });
      }
      case "importar_link": {
        const importado = importarLinkOficialML(body);
        return NextResponse.json({
          ...estadoOAuthPublicoML(),
          importado,
          pendentesLink: listarPendentesLinkML(),
        });
      }
      case "desconectar": {
        desconectarOAuthML();
        return NextResponse.json({
          ...estadoOAuthPublicoML(),
          pendentesLink: listarPendentesLinkML(),
        });
      }
    }
  } catch (e) {
    return NextResponse.json(
      { erro: e instanceof Error ? e.message : "Falha na integração com o Mercado Livre" },
      { status: 422 }
    );
  }
}
