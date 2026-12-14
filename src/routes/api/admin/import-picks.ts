import { createFileRoute } from "@tanstack/react-router";
import { GatewayError, streamResponse } from "@lovable.dev/ai-gateway";
import { z } from "zod";

const pickSchema = z.object({
  league: z.string().trim().max(80),
  match: z.string().trim().max(180),
  market: z.string().trim().max(180),
  odds: z.number().finite().min(0).max(10000),
  stake: z.string().trim().max(60),
  confidence: z.number().int().min(1).max(10),
  roi: z.number().finite().min(-1000).max(10000),
  analysis: z.string().trim().max(3000),
  event_time: z.string().trim().max(100),
});

const resultSchema = z.object({ picks: z.array(pickSchema).max(30) });

const jsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    picks: {
      type: "array",
      maxItems: 30,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          league: { type: "string" },
          match: { type: "string" },
          market: { type: "string" },
          odds: { type: "number" },
          stake: { type: "string" },
          confidence: { type: "integer", minimum: 1, maximum: 10 },
          roi: { type: "number" },
          analysis: { type: "string" },
          event_time: { type: "string" },
        },
        required: [
          "league",
          "match",
          "market",
          "odds",
          "stake",
          "confidence",
          "roi",
          "analysis",
          "event_time",
        ],
      },
    },
  },
  required: ["picks"],
} as const;

export const Route = createFileRoute("/api/admin/import-picks")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
        if (!token) return Response.json({ error: "Inicia sesión" }, { status: 401 });

        const { createClient } = await import("@supabase/supabase-js");
        const supabase = createClient(
          process.env["SUPABASE_URL"]!,
          process.env["SUPABASE_PUBLISHABLE_KEY"]!,
          {
            global: { headers: { Authorization: `Bearer ${token}` } },
            auth: { persistSession: false, autoRefreshToken: false },
          },
        );
        const { data: authData } = await supabase.auth.getUser(token);
        if (!authData.user) return Response.json({ error: "Inicia sesión" }, { status: 401 });

        const { data: roles } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", authData.user.id);
        if (!roles?.some((row) => row.role === "admin")) {
          return Response.json({ error: "Solo el administrador puede importar picks" }, { status: 403 });
        }

        let image: File;
        try {
          const form = await request.formData();
          const value = form.get("image");
          if (!(value instanceof File)) throw new Error("missing image");
          image = value;
        } catch {
          return Response.json({ error: "Adjunta una captura" }, { status: 400 });
        }
        if (!["image/png", "image/jpeg", "image/webp"].includes(image.type) || image.size === 0) {
          return Response.json({ error: "Usa una imagen PNG, JPG o WebP" }, { status: 400 });
        }
        if (image.size > 8 * 1024 * 1024) {
          return Response.json({ error: "La imagen no puede superar 8 MB" }, { status: 400 });
        }

        try {
          const bytes = await image.arrayBuffer();
          const imageUrl = `data:${image.type};base64,${Buffer.from(bytes).toString("base64")}`;
          const stream = await streamResponse({
            model: "openai/gpt-6.1-sol",
            instructions:
              "Extraes picks de apuestas de capturas. Transcribe solo información visible; no inventes datos ni des pronósticos. Devuelve JSON con la estructura solicitada. Cada pick debe incluir league, match, market, odds, stake, confidence, roi, analysis y event_time. Si un dato no aparece, usa una cadena vacía para textos, 0 para odds, 2% bankroll para stake, 7 para confidence y 0 para roi. No inventes cuotas: el administrador completará las que queden en 0 antes de publicar. Cuando varias selecciones consecutivas pertenezcan claramente al mismo partido, repite ese partido en cada pick; si no se puede determinar, deja match vacío. Convierte cuotas americanas a decimales cuando sea posible. No agregues texto fuera del JSON.",
            input: [
              {
                role: "user",
                content: [
                  {
                    type: "input_text",
                    text: "Lee esta captura y extrae todos los picks en JSON. Conserva partido, mercado y cuota con precisión.",
                  },
                  { type: "input_image", image_url: imageUrl, detail: "high" },
                ],
              },
            ],
            text: {
              format: {
                type: "json_schema",
                name: "picks_import",
                schema: jsonSchema,
                strict: true,
              },
            },
            max_output_tokens: 8000,
          });

          let output = "";
          for await (const event of stream) {
            if (event.type === "response.output_text.delta") output += event.delta;
          }

          const parsed = resultSchema.safeParse(JSON.parse(output));
          if (!parsed.success) {
            return Response.json(
              { error: "No pude interpretar la captura. Prueba con una imagen más nítida." },
              { status: 422 },
            );
          }
          return Response.json(parsed.data, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (error) {
          if (error instanceof GatewayError) {
            console.error("AI pick import failed", error.code, error.ids);
          } else {
            console.error("AI pick import response failed");
          }
          return Response.json(
            { error: "No se pudo leer la captura. Revisa que el texto se vea claro e inténtalo otra vez." },
            { status: 502 },
          );
        }
      },
    },
  },
});
