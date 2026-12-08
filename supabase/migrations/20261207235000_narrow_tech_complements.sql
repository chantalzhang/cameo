-- Narrow tech and startup complements so gaming and general filmmaker accounts
-- must earn a spot through clip/catalog similarity rather than a broad role edge.

delete from public.role_complements
where (role_slug = 'tech' and complement_role_slug in ('gaming', 'filmmaker'))
   or (role_slug = 'startup_builder' and complement_role_slug = 'filmmaker');
