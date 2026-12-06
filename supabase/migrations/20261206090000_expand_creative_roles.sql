insert into public.creative_roles (slug, label) values
    ('musician', 'Musician / vocalist'),
    ('music_producer', 'Music producer / audio creator'),
    ('dancer', 'Dancer / choreographer'),
    ('visual_artist', 'Visual artist'),
    ('illustrator', 'Illustrator'),
    ('animator_3d', 'Animator / 3D artist'),
    ('creative_coder', 'Creative coder'),
    ('chef', 'Chef / food creator');

insert into public.role_complements (role_slug, complement_role_slug)
select role_slug, unnest(complements)
from (values
    ('musician', array['music_producer', 'filmmaker', 'dancer', 'animator_3d', 'visual_artist', 'creative_coder']),
    ('music_producer', array['musician', 'filmmaker', 'dancer', 'animator_3d']),
    ('dancer', array['musician', 'music_producer', 'filmmaker', 'photographer', 'fashion_designer', 'fashion_creator_stylist']),
    ('visual_artist', array['photographer', 'filmmaker', 'animator_3d', 'creative_coder', 'illustrator']),
    ('illustrator', array['animator_3d', 'musician', 'fashion_designer', 'filmmaker', 'creative_coder']),
    ('animator_3d', array['musician', 'music_producer', 'filmmaker', 'illustrator', 'creative_coder', 'fashion_designer']),
    ('creative_coder', array['visual_artist', 'animator_3d', 'musician', 'fashion_designer', 'filmmaker']),
    ('chef', array['photographer', 'filmmaker', 'illustrator']),
    ('photographer', array['musician', 'dancer', 'visual_artist', 'chef']),
    ('filmmaker', array['musician', 'music_producer', 'dancer', 'visual_artist', 'animator_3d', 'creative_coder', 'chef']),
    ('fashion_designer', array['illustrator', 'visual_artist', 'creative_coder', 'animator_3d'])
) as mapping(role_slug, complements);
