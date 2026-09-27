import { serve } from "https://deno.land/std@0.177.0/http/server.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { title, description } = await req.json();

    if (!title) {
      throw new Error("Task title is required");
    }

    const openAiKey = Deno.env.get("OPENAI_API_KEY");
    if (!openAiKey) {
      throw new Error("Missing OPENAI_API_KEY environment variable");
    }

    const prompt = `
      You are an expert productivity assistant.
      The user is working on a task titled: "${title}".
      ${description ? `Current notes/description: "${description}"` : ""}
      
      Please provide a highly structured and markdown-formatted description with a plan, and also generate a list of 3 to 6 actionable subtasks to complete this task.
      Output ONLY valid JSON in the exact format below, with no markdown code block wrapping around the JSON:
      {
        "description": "## Сгенерированное описание\\n\\n[Detailed markdown description and notes]",
        "subtasks": ["Subtask 1", "Subtask 2", "Subtask 3"]
      }
    `;

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${openAiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.7,
      }),
    });

    const data = await response.json();
    
    if (data.error) {
      throw new Error(data.error.message);
    }

    const content = data.choices[0].message.content.trim();
    let result;
    try {
      result = JSON.parse(content);
    } catch (e) {
      // Attempt to clean the output if wrapped in markdown
      const cleaned = content.replace(/^```json/i, '').replace(/```$/i, '').trim();
      result = JSON.parse(cleaned);
    }

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 400,
    });
  }
});
