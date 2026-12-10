import "server-only";

import type { PoolClient } from "pg";
import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { withCompanyContext } from "@/lib/db";
import {
  parseTirraActionPayload,
  parseTirraConfirmation,
  type TirraActionPayload,
  type TirraActionType,
  type TirraConfirmation,
} from "@/lib/supervisor-lab/action-proposal-domain";

export type TirraActionResult = { id: string; href: string; message: string; [key: string]: unknown };
export class RecoverableTirraActionError extends ApiError {}
export type TirraActionProposal = {
  id: string;
  actionType: TirraActionType;
  status: "pending" | "confirmed" | "cancelled" | "expired" | "failed";
  transcript: string;
  payload: TirraActionPayload;
  result: TirraActionResult | null;
  errorMessage: string;
  createdAt: string;
  expiresAt: string;
};

type ProposalRow = {
  id: string;
  action_type: TirraActionType;
  status: TirraActionProposal["status"];
  transcript: string;
  payload: TirraActionPayload;
  result: TirraActionResult;
  error_message: string;
  created_at: string;
  expires_at: string;
};

function mapProposal(row: ProposalRow): TirraActionProposal {
  return {
    id: row.id,
    actionType: row.action_type,
    status: row.status,
    transcript: row.transcript,
    payload: parseTirraActionPayload(row.action_type, row.payload),
    result: row.status === "confirmed" ? row.result : null,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

const PROPOSAL_COLUMNS = `id::text, action_type, status, transcript, payload, result,
  error_message, created_at::text, expires_at::text`;

export async function createActionProposal(
  session: AuthSession,
  input: { actionType: TirraActionType; transcript: string; payload: unknown },
): Promise<TirraActionProposal> {
  const transcript = input.transcript.trim();
  if (!transcript || transcript.length > 4000) throw new ApiError(400, "La transcripción debe tener entre 1 y 4000 caracteres");
  const payload = parseTirraActionPayload(input.actionType, input.payload);
  return withCompanyContext(session.companyId, async (client) => {
    await client.query(
      `DELETE FROM tirra_action_proposals
        WHERE empresa_id = $1 AND purge_after < NOW()`,
      [session.companyId],
    );
    const row = (await client.query<ProposalRow>(
      `INSERT INTO tirra_action_proposals (empresa_id, user_id, action_type, transcript, payload)
       VALUES ($1, $2::uuid, $3, $4, $5::jsonb)
       RETURNING ${PROPOSAL_COLUMNS}`,
      [session.companyId, session.userId, input.actionType, transcript, JSON.stringify(payload)],
    )).rows[0];
    if (!row) throw new ApiError(500, "No se pudo preparar la acción");
    return mapProposal(row);
  });
}

export async function getActionProposal(session: AuthSession, id: string): Promise<TirraActionProposal> {
  return withCompanyContext(session.companyId, async (client) => {
    await client.query(
      `UPDATE tirra_action_proposals
          SET status = 'expired', updated_at = NOW()
        WHERE id = $1::uuid AND empresa_id = $2 AND user_id = $3::uuid
          AND status = 'pending' AND expires_at <= NOW()`,
      [id, session.companyId, session.userId],
    );
    const row = (await client.query<ProposalRow>(
      `SELECT ${PROPOSAL_COLUMNS} FROM tirra_action_proposals
        WHERE id = $1::uuid AND empresa_id = $2 AND user_id = $3::uuid`,
      [id, session.companyId, session.userId],
    )).rows[0];
    if (!row) throw new ApiError(404, "Propuesta no encontrada");
    return mapProposal(row);
  });
}

export async function cancelActionProposal(session: AuthSession, id: string): Promise<TirraActionProposal> {
  return withCompanyContext(session.companyId, async (client) => {
    const row = (await client.query<ProposalRow>(
      `UPDATE tirra_action_proposals
          SET status = 'cancelled', cancelled_at = NOW(), updated_at = NOW()
        WHERE id = $1::uuid AND empresa_id = $2 AND user_id = $3::uuid AND status = 'pending'
        RETURNING ${PROPOSAL_COLUMNS}`,
      [id, session.companyId, session.userId],
    )).rows[0];
    if (!row) throw new ApiError(409, "La propuesta ya no se puede cancelar");
    return mapProposal(row);
  });
}

type ProposalExecutor = (
  proposal: TirraActionProposal,
  confirmation: TirraConfirmation,
  client: PoolClient,
) => Promise<TirraActionResult>;

export async function confirmActionProposal(
  session: AuthSession,
  id: string,
  confirmationInput: unknown,
  executor: ProposalExecutor,
): Promise<TirraActionResult> {
  const confirmation = parseTirraConfirmation(confirmationInput);
  const outcome = await withCompanyContext<{ result?: TirraActionResult; error?: unknown }>(session.companyId, async (client) => {
    const row = (await client.query<ProposalRow>(
      `SELECT ${PROPOSAL_COLUMNS} FROM tirra_action_proposals
        WHERE id = $1::uuid AND empresa_id = $2 AND user_id = $3::uuid
        FOR UPDATE`,
      [id, session.companyId, session.userId],
    )).rows[0];
    if (!row) throw new ApiError(404, "Propuesta no encontrada");
    const proposal = mapProposal(row);
    if (proposal.status === "confirmed" && proposal.result) return { result: proposal.result };
    if (proposal.status !== "pending") throw new ApiError(409, "La propuesta ya no está pendiente");
    if (Date.parse(proposal.expiresAt) <= Date.now()) {
      await client.query(
        `UPDATE tirra_action_proposals SET status='expired', updated_at=NOW()
          WHERE id=$1::uuid AND empresa_id=$2 AND user_id=$3::uuid`,
        [id, session.companyId, session.userId],
      );
      throw new ApiError(409, "La propuesta venció; pedile a LA TIRRA que la prepare nuevamente");
    }
    await client.query('SAVEPOINT tirra_action_execute');
    try {
      const result = await executor(proposal, confirmation, client);
      await client.query(
        `UPDATE tirra_action_proposals
            SET status='confirmed', result=$1::jsonb, confirmed_at=NOW(), updated_at=NOW()
          WHERE id=$2::uuid AND empresa_id=$3 AND user_id=$4::uuid`,
        [JSON.stringify(result), id, session.companyId, session.userId],
      );
      await client.query('RELEASE SAVEPOINT tirra_action_execute');
      return { result };
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT tirra_action_execute');
      await client.query('RELEASE SAVEPOINT tirra_action_execute');
      if (error instanceof RecoverableTirraActionError) return { error };
      await client.query(
        `UPDATE tirra_action_proposals
            SET status='failed', error_message=$1, updated_at=NOW()
          WHERE id=$2::uuid AND empresa_id=$3 AND user_id=$4::uuid`,
        [error instanceof Error ? error.message.slice(0, 1000) : "Error al ejecutar", id, session.companyId, session.userId],
      );
      return { error };
    }
  });
  if (outcome.error) throw outcome.error;
  if (!outcome.result) throw new ApiError(500, "La acción no devolvió resultado");
  return outcome.result;
}

