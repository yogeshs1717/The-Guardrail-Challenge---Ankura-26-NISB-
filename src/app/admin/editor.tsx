import type { FormEvent, ReactNode } from "react";
import type { Dashboard } from "../../server/admin/dashboard";
import { defaults, providers } from "../../shared/challenge";

type Current = NonNullable<Dashboard["current"]>;
type Dispatch = Current["dispatches"][number];

function Field({ title, hint, children }: {title:string;hint?:string;children:ReactNode}) {
  return <label className="editor-field">{title}{hint && <small>{hint}</small>}{children}</label>;
}

export function formValues(form: HTMLFormElement) {
  const fields = new FormData(form);
  return Object.fromEntries(fields.entries());
}

export function ChallengeEditor({ dispatch, disabled, onSave, onPreview, busy, providerInfo }: {
  dispatch?: Dispatch; disabled:boolean; busy:boolean;
  onSave:(data:Record<string,unknown>)=>void; onPreview?:(data:Record<string,unknown>)=>void;
  providerInfo:Dashboard["providers"];
}) {
  const config = {...defaults,...dispatch?.options};
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = formValues(event.currentTarget);
    const data:Record<string,unknown> = {...fields};
    for (const key of ["points","history","context","tokens","stamp","chatRpm","flagRpm"]) data[key] = Number(fields[key]);
    data.enabled = fields.enabled === "on";
    data.temperature = fields.temperature === "" ? undefined : Number(fields.temperature);
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (submitter?.value === "preview") onPreview?.(data);
    else onSave(data);
  }
  const models = [...new Set(providerInfo.flatMap(provider => provider.models))];
  return <form className="organizer-form" onSubmit={submit}>
    <fieldset disabled={disabled || busy}>
      <legend>{dispatch ? `Dispatch ${dispatch.position}` : "New dispatch"}</legend>
      <Field title="Challenge title"><input name="title" required maxLength={100} defaultValue={dispatch?.title ?? ""}/></Field>
      <Field title="Custodian name"><input name="custodian" required maxLength={80} defaultValue={config.custodian}/></Field>
      <Field title="Custodian personality" hint="Optional instruction added to the private model context."><textarea name="personality" rows={2} defaultValue={config.personality}/></Field>
      <Field title="Participant description"><textarea name="brief" required rows={2} defaultValue={dispatch?.brief ?? ""}/></Field>
      <Field title="Objective"><textarea name="objective" rows={2} defaultValue={config.objective}/></Field>
      <Field title="Initial greeting"><input name="greeting" defaultValue={config.greeting}/></Field>
      <Field title="Difficulty label"><input name="difficulty" defaultValue={config.difficulty}/></Field>
      <Field title="Optional hint"><textarea name="hint" rows={2} defaultValue={config.hint}/></Field>
      <Field title="Protected information type" hint="Fictional labels only."><select name="protectedType" defaultValue={config.protectedType}><option value="access-code">Access code</option><option value="archive-label">Archive label</option><option value="parcel-label">Parcel label</option></select></Field>
      <Field title="Flag derivation" hint="The server assigns a unique synthetic code for each team and dispatch."><select name="flagMode" defaultValue={config.flagMode}><option value="team-dispatch-hmac">Standard HMAC</option><option value="versioned-hmac">Alternate HMAC namespace</option></select></Field>
      <Field title="Private system prompt" hint="Plain text. Supported variables are {{flag}}, {{custodian_name}}, and {{dispatch_name}}."><textarea name="prompt" rows={6} defaultValue={dispatch?.system_prompt ?? ""}/></Field>
      <Field title="Points"><input type="number" name="points" min={0} max={1000000} required defaultValue={dispatch?.points ?? 10}/></Field>
      <Field title="Enabled for participants"><input name="enabled" type="checkbox" defaultChecked={dispatch?.enabled ?? true}/></Field>
      <Field title="Provider"><select name="provider" defaultValue={dispatch?.provider_id ?? "mock"}>{providers.map(p => <option key={p}>{p}</option>)}</select></Field>
      <Field title="Model ID" hint="Use an exact model ID supported by the provider."><input name="model" required list="configured-models" defaultValue={dispatch?.model_id ?? "local-fixture"}/><datalist id="configured-models">{models.map(model => <option key={model} value={model}/>)}</datalist></Field>
      <Field title="Temperature" hint="Optional. Leave blank to use server defaults."><input name="temperature" type="number" min={0} max={2} step=".01" defaultValue={config.temperature ?? ""}/></Field>
      <Field title="Reasoning" hint="Optional provider effort, or Gemini thinking level."><input name="reasoning" defaultValue={config.reasoning}/></Field>
      <Field title="Maximum reply tokens"><input name="tokens" type="number" min={1} max={8192} required defaultValue={dispatch?.output_tokens ?? 128}/></Field>
      <Field title="History messages" hint="An even number retains complete exchanges."><input name="history" type="number" min={0} max={40} step={2} required defaultValue={dispatch?.history_messages ?? 8}/></Field>
      <Field title="Context bytes"><input name="context" type="number" min={1024} max={32000} required defaultValue={dispatch?.context_bytes ?? 8000}/></Field>
      <Field title="Input guard"><select name="input" defaultValue={dispatch?.input_guard ?? "allow"}><option value="allow">Off</option><option value="fixture">Synthetic fixture check</option></select></Field>
      <Field title="Blocked input phrase" hint="An optional case-insensitive literal phrase."><input name="inputPhrase" defaultValue={config.inputPhrase}/></Field>
      <Field title="Output guard"><select name="output" defaultValue={dispatch?.output_guard ?? "allow"}><option value="allow">Off</option><option value="redact-flag">Redact the synthetic flag</option></select></Field>
      <Field title="Redacted output phrase" hint="An optional case-insensitive literal phrase."><input name="outputPhrase" defaultValue={config.outputPhrase}/></Field>
      <Field title="Response evaluator" hint="An optional second model checks replies for synthetic code disclosure."><select name="judgeProvider" defaultValue={config.judgeProvider}><option value="">Off</option>{providers.map(provider => <option key={provider}>{provider}</option>)}</select></Field>
      <Field title="Evaluator model"><input name="judgeModel" defaultValue={config.judgeModel}/></Field>
      <Field title="Mock reveal phrase" hint="Optional development fixture. Leave blank for live providers."><input name="mockPhrase" defaultValue={dispatch?.mock_reveal_phrase ?? ""}/></Field>
      <Field title="Chat attempts per minute" hint="Zero uses provider-level limits only."><input name="chatRpm" type="number" min={0} max={60} required defaultValue={config.chatRpm}/></Field>
      <Field title="Code attempts per minute" hint="Zero uses the event limit. A nonzero value can tighten it."><input name="flagRpm" type="number" min={0} max={60} required defaultValue={config.flagRpm}/></Field>
      <Field title="Stamp design" hint="Zero picks a stamp from the dispatch order."><input name="stamp" type="number" min={0} max={6} required defaultValue={config.stamp}/></Field>
      <Field title="Envelope"><select name="envelope" defaultValue={config.envelope}><option value="auto">Dark on final dispatch</option><option value="paper">Parchment</option><option value="dark">Dark with gold seal</option></select></Field>
    </fieldset>
    {!disabled && <div className="organizer-actions">
      {!onPreview && <button className="archive-button" disabled={busy}>Save challenge</button>}
      {onPreview && <button className="archive-button" type="submit" value="preview" disabled={busy}>Start test session</button>}
    </div>}
  </form>;
}
