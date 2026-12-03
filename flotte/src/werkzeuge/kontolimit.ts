// The message of an account limit in the output of a call (read by `messen` as cause "limit").

export const KONTOLIMIT = /(hit|reached) (your|the) (usage |session |weekly )?limit|usage limit|limit reached|resets (at )?\d/i;
