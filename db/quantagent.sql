-- One-time installation in a PG-mode CloudBase project. Never store the raw gateway credential here.
BEGIN;
CREATE SCHEMA quantagent;
REVOKE ALL ON SCHEMA quantagent FROM PUBLIC, anon, authenticated;
CREATE TABLE quantagent.profiles (
    uid text PRIMARY KEY, revision integer NOT NULL, payload text NOT NULL,
    updated timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON quantagent.profiles FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.qa_state_v1(gate text, op text, uid_key text, expected integer, body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE result jsonb;
BEGIN
    IF encode(sha256(convert_to(coalesce(gate,''),'UTF8')),'hex') <> '__GATE_HASH__'
       OR coalesce(uid_key,'') !~ '^[a-f0-9]{64}$' OR octet_length(body)>4000000 THEN
       RAISE EXCEPTION 'request denied';
    END IF;
    IF op = 'get' THEN
        SELECT jsonb_build_object('v',revision,'data',payload) INTO result
        FROM quantagent.profiles WHERE uid=uid_key;
    ELSIF op = 'new' THEN
        INSERT INTO quantagent.profiles(uid,revision,payload) VALUES(uid_key,1,body)
        ON CONFLICT DO NOTHING RETURNING jsonb_build_object('v',revision) INTO result;
    ELSIF op = 'save' THEN
        UPDATE quantagent.profiles SET revision=revision+1,payload=body,updated=now()
        WHERE uid=uid_key AND revision=expected RETURNING jsonb_build_object('v',revision) INTO result;
    END IF;
    RETURN coalesce(result,'{}'::jsonb);
END
$$;
REVOKE ALL ON FUNCTION public.qa_state_v1(text,text,text,integer,text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.qa_state_v1(text,text,text,integer,text) TO anon;
NOTIFY pgrst,'reload schema';
COMMIT;
