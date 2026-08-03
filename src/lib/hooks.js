import { useCallback, useEffect, useState } from "react";
import { resources } from "./api.js";

export function useResource(resource, params = {}) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const key = JSON.stringify(params);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await resources.list(resource, params);
      setData(payload.data);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }, [resource, key]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, loading, error, reload: load, setData };
}

export function useRecord(resource, id) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await resources.get(resource, id);
      setData(payload.data);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }, [resource, id]);
  useEffect(() => {
    if (id) load();
  }, [load, id]);
  return { data, loading, error, reload: load, setData };
}
