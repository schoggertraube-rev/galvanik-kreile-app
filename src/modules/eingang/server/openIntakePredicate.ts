import 'server-only';
import {sql} from 'drizzle-orm';
import {formatOpenIntakePredicate} from '../formatOpenIntakePredicate';

/** Canonical open-intake qualification; callers retain their tenant and access predicates. */
export function openIntakePredicate(alias:'source'|'candidate'='source'){
 return formatOpenIntakePredicate(sql, sql.identifier(alias));
}
