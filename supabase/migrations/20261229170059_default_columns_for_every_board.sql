-- Un cliente creado con ícono propio (tienda, cámara, etc.) nacía sin columnas,
-- porque el trigger solo miraba el ícono «hash». Solo las carpetas van sin tablero.
CREATE OR REPLACE TRIGGER create_default_columns_trigger
  AFTER INSERT ON public.sistema_projects
  FOR EACH ROW
  WHEN (NEW.icon IS DISTINCT FROM 'folder')
  EXECUTE FUNCTION public.create_default_columns();
