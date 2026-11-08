import { memo } from 'react'
import { Link } from 'react-router-dom'
import { paths } from '../../../lib/constants'

export interface IPokemonListItemProps {
	name: string
	height: number
	imageUrl: string
}

const PokemonListItem = memo(({ name, height, imageUrl }: IPokemonListItemProps) => {
	return (
		<Link
			to={`${paths.BASE}${name}`}
			className="animate flex h-full transform flex-col items-center gap-2 rounded-lg bg-stone-600 p-4 text-white duration-300 ease-in-out hover:scale-105 hover:bg-stone-400"
		>
			<div className="flex h-24 w-full items-center justify-center overflow-hidden">
				<img src={imageUrl} alt={name} loading="lazy" className="h-full w-auto object-contain" />
			</div>
			<h3 className="w-full truncate text-center text-lg font-semibold capitalize">{name}</h3>
			<p>Height: {height}</p>
		</Link>
	)
})
export default PokemonListItem
